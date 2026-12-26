import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, Input, useSetting } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Check,
  ExternalLink,
  KeyRound,
  Plus,
  Terminal,
  Trash2,
  TriangleAlert,
  UserPlus,
} from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { CheckField, Field } from "@/components/Field";
import { HelpPopover } from "@/components/HelpPopover";
import { LobbyServerIcon } from "@/components/LobbyServerIcon";
import { OptionSelect } from "@/components/OptionSelect";
import { SettingList, SettingRow } from "@/components/SettingRow";
import { SlideDrawer } from "@/components/SlideDrawer";
import { Switch } from "@/components/ui/switch";
import { describeError } from "@/i18n/uiError";
import { identifierFieldProps } from "@/lib/identifierField";
import { updateStoredSetting } from "@/lib/storedSetting";
import { type HubLobbyServer, readMapServiceUrl } from "../../hub/api";
import { assetCdnBase } from "../../hub/assets/tier";
import { isHubOrigin, useTrustedHubUrl } from "../../hub/config";
import { hubIconUrl } from "../../hub/gameIcons";
import {
  refreshHubLobbyServers,
  useHubLobbyServers,
  useLobbyServerLook,
} from "../../hub/lobbyServers";
import {
  AUTO_AWAY_ENABLED_KEY,
  AUTO_AWAY_MINUTES_KEY,
  clampAwayMinutes,
  DEFAULT_AUTO_AWAY_MINUTES,
  MAX_AUTO_AWAY_MINUTES,
  MIN_AUTO_AWAY_MINUTES,
} from "../../multiplayer/awayStatus";
import { mpTachyonSignOut } from "../../multiplayer/bindings";
import { ConsoleDrawer } from "../../multiplayer/ConsoleDrawer";
import { useMoveServerKeyData } from "../../multiplayer/serverKeyData";
import {
  serverKeyFor,
  useConnection,
  useMultiplayer,
} from "../../multiplayer/store";
import {
  AddAccountForm,
  AddFooter,
  type LoginIdentity,
  loginTaken,
  serverOptions,
} from "../AddAccountForm";
import {
  lsDeleteCredential,
  lsGetCredential,
  lsStoreCredential,
} from "../bindings";
import {
  type AccountsConfig,
  allServers,
  CUSTOM_SERVERS_KEY,
  type CustomServersConfig,
  defaultAccounts,
  defaultCustomServers,
  LOBBY_ACCOUNTS_KEY,
  type LobbyAccount,
  type LobbyServer,
  resolveRecoveredAccount,
  serverNotice,
  serverProtocol,
  type TlsStyle,
  useCustomServers,
  useLobbyAccounts,
} from "../config";
import {
  discoverableHubServers,
  hubServerNeedsSelfSigned,
  hubServerToLobbyServer,
} from "../discover";
import { onDrawerRequest, takeDrawerRequest } from "../drawerRequest";
import { PasswordRecoveryForm } from "../PasswordRecoveryForm";
import { RegisterForm } from "../RegisterForm";
import { AutojoinChannels } from "./components/AutojoinChannels";
import { ClaimHubPage } from "./components/ClaimHubPage";

/**
 * uberserver: the lobby server behind lobby.recoilengine.org. This fork rather than
 * `spring/uberserver` upstream, because its readme is a start-to-finish deployment
 * guide (Docker Compose, MariaDB, systemd) rather than a bare install list.
 */
const UBERSERVER_URL = "https://github.com/ScarylePoo/uberserver";

/**
 * What a login or server drawer is showing. Adding edits a `draft` that is only
 * written when the player presses Add, so closing it leaves nothing behind.
 * Editing saves as the player goes. `added` marks an entry the player has just
 * added, so the drawer can say so.
 */
type DrawerState<T> =
  | { mode: "add"; draft: T }
  | {
      mode: "edit";
      id: string;
      added?: boolean;
      /** Offer to sign in or register on the server, as it was found on the hub. */
      offer?: boolean;
      /** Put the cursor in the password field, for a refused password. */
      focusPassword?: boolean;
    };

/** What the save line at the foot of an edit drawer says. */
type SaveStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; text: string }
  | { kind: "error"; text: string };

const IDLE: SaveStatus = { kind: "idle" };

/**
 * Move a saved secret from one login's keychain key to another's. Resolves with
 * whether there was a secret to move, and rejects when the keychain refused a
 * read or a write. The old entry is removed last, and only best effort, so a
 * failure part way never loses the only copy.
 */
async function moveCredential(
  from: LoginIdentity,
  to: LoginIdentity,
): Promise<boolean> {
  const { secret } = await lsGetCredential(from);
  if (secret == null) return false;
  await lsStoreCredential({ ...to, secret });
  lsDeleteCredential(from).catch(() => {
    // a leftover keychain entry is harmless
  });
  return true;
}

const validPort = (port: number) =>
  Number.isInteger(port) && port >= 1 && port <= 65535;

/**
 * The lobby-servers settings section (`/settings/lobby-servers`). Splits into
 * Accounts (logins the user manages) and Servers (one list of built-ins and the
 * user's own, the latter editable through a drawer). A new login or server is a
 * draft until the player presses Add. After that its fields persist as they
 * change, via the frame settings store. Passwords live only in the OS keychain
 * (`ls_*_credential`).
 */
export default function LobbyServersSettings() {
  const { t } = useLingui();
  const [accountsCfg, setAccountsCfg] = useLobbyAccounts();
  const [customCfg, setCustomCfg] = useCustomServers();
  const [consoleOpen, setConsoleOpen] = useState(false);
  // The connection whose row opened the console, so it defaults to that
  // account rather than whichever happens to be focused (issue #2847). The
  // drawer's own picker still lets the user switch once more than one
  // connection is live.
  const [consoleServerKey, setConsoleServerKey] = useState<string | null>(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  // The server the register drawer starts on, when it was opened for one.
  const [registerServerId, setRegisterServerId] = useState<string>();
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  // The login drawer: a draft being added, or a saved login (null = closed).
  const [accountDrawer, setAccountDrawer] =
    useState<DrawerState<LobbyAccount> | null>(null);
  // The custom server drawer, the same way. Built-ins never open one.
  const [serverDrawer, setServerDrawer] =
    useState<DrawerState<LobbyServer> | null>(null);
  // The hub server waiting on the player's answer about its self-signed
  // certificate (issue #5584), or null.
  const [selfSignedPrompt, setSelfSignedPrompt] =
    useState<HubLobbyServer | null>(null);
  const [autoRejoin, setAutoRejoin] = useSetting<boolean>(
    "multiplayer.autoRejoin",
    true,
  );
  const [autoConnect, setAutoConnect] = useSetting<boolean>(
    "multiplayer.autoConnect",
    false,
  );
  const [autoAway, setAutoAway] = useSetting<boolean>(
    AUTO_AWAY_ENABLED_KEY,
    true,
  );
  const moveServerKeyData = useMoveServerKeyData();

  const servers = allServers(customCfg.servers);

  // A server the hub has listed since launch shows its icon once this lands.
  const hubUrl = useTrustedHubUrl();
  useEffect(() => {
    if (hubUrl) void refreshHubLobbyServers(hubUrl);
  }, [hubUrl]);
  const discoverable = discoverableHubServers(useHubLobbyServers(), servers);

  // The drawer request effect below runs once, so it reads the logins through
  // this rather than the render it was made in.
  const accountsRef = useRef(accountsCfg.accounts);
  accountsRef.current = accountsCfg.accounts;

  // Writes fold over what is stored rather than this render's copy, because a
  // keychain move finishes renders later and must not undo what happened since.
  const writeAccounts = (change: (prev: LobbyAccount[]) => LobbyAccount[]) =>
    updateStoredSetting<AccountsConfig>(
      LOBBY_ACCOUNTS_KEY,
      defaultAccounts,
      setAccountsCfg,
      (prev) => ({ ...prev, accounts: change(prev.accounts) }),
    );
  const writeServers = (change: (prev: LobbyServer[]) => LobbyServer[]) =>
    updateStoredSetting<CustomServersConfig>(
      CUSTOM_SERVERS_KEY,
      defaultCustomServers,
      setCustomCfg,
      (prev) => ({ ...prev, servers: change(prev.servers) }),
    );

  const addAccount = () =>
    setAccountDrawer({
      mode: "add",
      draft: {
        id: crypto.randomUUID(),
        serverId: servers[0]?.id ?? "",
        username: "",
        hasSecret: false,
      },
    });

  // Recovery hands back a username, not a password (the server emailed that
  // straight to the user). An existing login opens for editing, so the player
  // can paste the emailed password in. Otherwise the add drawer opens with the
  // username filled in, and nothing is saved until the player adds it.
  const handleRecoverySignIn = (serverId: string, username: string) => {
    const result = resolveRecoveredAccount(
      accountsCfg.accounts,
      serverId,
      username,
    );
    setRecoveryOpen(false);
    const draft = result.accounts.find((a) => a.id === result.id);
    if (result.accounts === accountsCfg.accounts || !draft) {
      setAccountDrawer({ mode: "edit", id: result.id });
    } else {
      setAccountDrawer({ mode: "add", draft });
    }
  };

  const commitAccount = (a: LobbyAccount) => {
    writeAccounts((prev) => [...prev, a]);
    setAccountDrawer({ mode: "edit", id: a.id, added: true });
  };

  const updateAccount = (id: string, patch: Partial<LobbyAccount>) =>
    writeAccounts((prev) =>
      prev.map((a) => (a.id === id ? { ...a, ...patch } : a)),
    );

  const removeAccount = (a: LobbyAccount) => {
    setAccountDrawer(null);
    writeAccounts((prev) => prev.filter((x) => x.id !== a.id));
    // Best effort. A leftover keychain entry is harmless.
    lsDeleteCredential({ serverId: a.serverId, username: a.username }).catch(
      () => {},
    );
  };

  const addCustomServer = () =>
    setServerDrawer({
      mode: "add",
      draft: {
        id: crypto.randomUUID(),
        name: "",
        host: "",
        port: 8200,
        tls: false,
        allowSelfSigned: false,
      },
    });

  // An invite link to a server with no login, or to one coilbox has no entry
  // for, sends the player here with a drawer to open (issue #3382). Both are
  // drafts like any other: the link filled the form in, and only the player
  // pressing Add saves anything.
  useEffect(() => {
    const open = () => {
      const request = takeDrawerRequest();
      if (!request) return;
      if (request.kind === "password") {
        // A login the player has removed since the refusal has nothing to open.
        const account = accountsRef.current.find(
          (a) =>
            a.serverId === request.serverId && a.username === request.username,
        );
        if (account) {
          setAccountDrawer({
            mode: "edit",
            id: account.id,
            focusPassword: true,
          });
        }
      } else if (request.kind === "login") {
        setAccountDrawer({
          mode: "add",
          draft: {
            id: crypto.randomUUID(),
            serverId: request.serverId,
            username: "",
            hasSecret: false,
          },
        });
      } else {
        setServerDrawer({
          mode: "add",
          draft: {
            id: crypto.randomUUID(),
            name: "",
            host: request.host,
            port: request.port,
            tls: false,
            allowSelfSigned: false,
          },
        });
      }
    };
    open();
    return onDrawerRequest(open);
  }, []);

  // One click adds the hub's server as a custom one and opens it, with an offer
  // to sign in or register. Nothing is signed in or registered by the click. An
  // address with a self-signed certificate is added only once the player agrees
  // to turn certificate checks off for it, because a server added without that
  // fails to connect over TLS.
  const addDiscoveredServer = (
    hub: HubLobbyServer,
    allowSelfSigned = false,
  ) => {
    const added = hubServerToLobbyServer(hub, crypto.randomUUID());
    if (!added) return;
    writeServers((prev) => [...prev, { ...added, allowSelfSigned }]);
    setServerDrawer({ mode: "edit", id: added.id, added: true, offer: true });
  };

  const askToAddDiscoveredServer = (hub: HubLobbyServer) => {
    if (hubServerNeedsSelfSigned(hub)) setSelfSignedPrompt(hub);
    else addDiscoveredServer(hub);
  };

  const offerSignIn = (serverId: string) => {
    setServerDrawer(null);
    setAccountDrawer({
      mode: "add",
      draft: {
        id: crypto.randomUUID(),
        serverId,
        username: "",
        hasSecret: false,
      },
    });
  };

  const offerRegister = (serverId: string) => {
    setServerDrawer(null);
    setRegisterServerId(serverId);
    setRegisterOpen(true);
  };

  const commitCustomServer = (s: LobbyServer) => {
    writeServers((prev) => [...prev, s]);
    setServerDrawer({ mode: "edit", id: s.id, added: true });
  };

  const updateCustomServer = (id: string, patch: Partial<LobbyServer>) => {
    const before = customCfg.servers.find((s) => s.id === id);
    writeServers((prev) =>
      prev.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    );
    // A host or port edit changes the server key of every login on this
    // server, so move each of their auto-join/favourites/ignores/notes
    // entries across (issue #2930).
    if (!before) return;
    const after = { ...before, ...patch };
    if (after.host === before.host && after.port === before.port) return;
    for (const acc of accountsCfg.accounts.filter((a) => a.serverId === id)) {
      moveServerKeyData(
        serverKeyFor(before, acc.username),
        serverKeyFor(after, acc.username),
      );
    }
  };

  const removeCustomServer = (s: LobbyServer) => {
    setServerDrawer(null);
    // Drop accounts pointing at this server (and best-effort delete their secrets).
    for (const a of accountsCfg.accounts.filter((x) => x.serverId === s.id)) {
      lsDeleteCredential({ serverId: a.serverId, username: a.username }).catch(
        () => {},
      );
    }
    writeAccounts((prev) => prev.filter((a) => a.serverId !== s.id));
    writeServers((prev) => prev.filter((x) => x.id !== s.id));
  };

  return (
    // `pb-8` so the last section clears the bottom of the scroll area rather than
    // ending flush against it.
    <div className="flex flex-col gap-10 pb-8">
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">
          <Trans>Connection</Trans>
        </h2>
        <SettingList>
          <SettingRow
            id="lobby-auto-connect"
            label={t`Log back in on startup`}
            helpLabel={t`About logging back in on startup`}
            help={
              <p>
                <Trans>
                  When Coilbox starts, it logs back in to every account that was
                  connected when it last closed. To connect one account every
                  time, open that login and turn on Connect on startup there.
                </Trans>
              </p>
            }
          >
            <Switch
              id="lobby-auto-connect"
              checked={autoConnect}
              onCheckedChange={(v) => setAutoConnect(v === true)}
            />
          </SettingRow>
          <SettingRow
            id="lobby-auto-rejoin"
            label={t`Reconnect automatically`}
            helpLabel={t`About reconnecting`}
            help={
              <p>
                <Trans>
                  If the server drops the connection, Coilbox logs back in and
                  rejoins your channels and last battle.
                </Trans>
              </p>
            }
          >
            <Switch
              id="lobby-auto-rejoin"
              checked={autoRejoin}
              onCheckedChange={(v) => setAutoRejoin(v === true)}
            />
          </SettingRow>
          <SettingRow
            id="lobby-auto-away"
            label={t`Set me away when idle`}
            helpLabel={t`About going away when idle`}
            help={
              <p>
                <Trans>
                  Everyone else sees you as away once you stop using Coilbox for
                  the time below. Using Coilbox again clears it. Away you set by
                  hand stays until you clear it.
                </Trans>
              </p>
            }
          >
            <Switch
              id="lobby-auto-away"
              checked={autoAway}
              onCheckedChange={(v) => setAutoAway(v === true)}
            />
          </SettingRow>
          {autoAway && <AwayMinutesRow />}
        </SettingList>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            <Trans>Accounts</Trans>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRecoveryOpen((o) => !o)}
              disabled={servers.length === 0}
            >
              <KeyRound /> <Trans>Forgot password</Trans>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setRegisterServerId(undefined);
                setRegisterOpen((o) => !o);
              }}
              disabled={servers.length === 0}
            >
              <UserPlus /> <Trans>Register</Trans>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={addAccount}
              disabled={servers.length === 0}
            >
              <Plus /> <Trans>Add login</Trans>
            </Button>
          </div>
        </div>
        {accountsCfg.accounts.length === 0 ? (
          <p className="rounded-md border border-border px-4 py-3 text-sm text-muted-foreground">
            <Trans>No logins yet. Add one to connect to a lobby.</Trans>
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
            {accountsCfg.accounts.map((a) => (
              <AccountListRow
                key={a.id}
                account={a}
                servers={servers}
                onOpen={() => setAccountDrawer({ mode: "edit", id: a.id })}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <h2 className="text-sm font-semibold">
              <Trans>Servers</Trans>
            </h2>
            <HelpPopover label={t`About hosting your own server`}>
              <p>
                <Trans>
                  Coilbox connects to any TASServer-compatible lobby, including
                  one you run yourself. lobby.recoilengine.org runs uberserver,
                  which has a full deployment guide using Docker and MariaDB.
                  Add yours as a custom server once it is running.
                </Trans>
              </p>
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => openUrl(UBERSERVER_URL).catch(() => {})}
              >
                <ExternalLink /> <Trans>Uberserver guide</Trans>
              </Button>
            </HelpPopover>
          </div>
          <Button variant="outline" size="sm" onClick={addCustomServer}>
            <Plus /> <Trans>Add custom server</Trans>
          </Button>
        </div>
        {/* One list: `allServers` already returns the built-ins first, then the
            user's own, so custom entries need no separate section. Only they get
            an `onOpen`, which is what makes their row a button. */}
        <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
          {servers.map((s) => (
            <ServerListRow
              key={s.id}
              server={s}
              catalog={servers}
              onOpen={
                s.builtin
                  ? undefined
                  : () => setServerDrawer({ mode: "edit", id: s.id })
              }
            />
          ))}
        </ul>
        {discoverable.length > 0 && hubUrl && (
          <DiscoverServers
            servers={discoverable}
            hubUrl={hubUrl}
            onAdd={askToAddDiscoveredServer}
          />
        )}
      </section>

      <RegisterDrawer
        open={registerOpen}
        servers={servers}
        defaultServerId={registerServerId}
        onClose={() => setRegisterOpen(false)}
      />
      <RecoveryDrawer
        open={recoveryOpen}
        servers={servers}
        onClose={() => setRecoveryOpen(false)}
        onSignIn={handleRecoverySignIn}
      />
      <AccountDrawer
        state={accountDrawer}
        accounts={accountsCfg.accounts}
        servers={servers}
        onAdd={commitAccount}
        onChange={updateAccount}
        onRemove={removeAccount}
        onOpenConsole={(serverKey) => {
          setConsoleServerKey(serverKey);
          setConsoleOpen(true);
        }}
        onClose={() => setAccountDrawer(null)}
      />
      <ServerDrawer
        state={serverDrawer}
        servers={customCfg.servers}
        onAdd={commitCustomServer}
        onChange={updateCustomServer}
        onRemove={removeCustomServer}
        onSignIn={offerSignIn}
        onRegister={offerRegister}
        onClose={() => setServerDrawer(null)}
      />
      <SelfSignedDrawer
        server={selfSignedPrompt}
        onAllow={(hub) => {
          setSelfSignedPrompt(null);
          addDiscoveredServer(hub, true);
        }}
        onClose={() => setSelfSignedPrompt(null)}
      />
      <ConsoleDrawer
        open={consoleOpen}
        serverKey={consoleServerKey}
        onClose={() => setConsoleOpen(false)}
      />
    </div>
  );
}

/**
 * How many idle minutes before the player shows as away. The field holds what
 * is typed until it loses focus or Enter is pressed, and only then saves the
 * clamped number, so clearing the field to retype it never saves a zero.
 */
function AwayMinutesRow() {
  const { t } = useLingui();
  const [minutes, setMinutes] = useSetting<number>(
    AUTO_AWAY_MINUTES_KEY,
    DEFAULT_AUTO_AWAY_MINUTES,
  );
  const [draft, setDraft] = useState<string | null>(null);

  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const typed = draft.trim() === "" ? Number.NaN : Number(draft);
    // An empty or unreadable entry keeps the saved value.
    if (Number.isFinite(typed)) setMinutes(clampAwayMinutes(typed));
  };

  return (
    <SettingRow
      id="lobby-away-minutes"
      label={t`Minutes before away`}
      description={t`${MIN_AUTO_AWAY_MINUTES} to ${MAX_AUTO_AWAY_MINUTES}`}
    >
      <Input
        id="lobby-away-minutes"
        aria-describedby="lobby-away-minutes-description"
        className="w-24"
        type="number"
        inputMode="numeric"
        min={MIN_AUTO_AWAY_MINUTES}
        max={MAX_AUTO_AWAY_MINUTES}
        step={1}
        value={draft ?? String(clampAwayMinutes(minutes))}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
      />
    </SettingRow>
  );
}

/**
 * Whether an account has a live connection, and how many users it sees. Reads
 * that account's own connection rather than the app's one focused connection,
 * so every connected login is marked, not only the focused one (issue #2846).
 */
function useAccountConnection(
  a: LobbyAccount,
  server: LobbyServer | undefined,
) {
  const key = server ? serverKeyFor(server, a.username) : null;
  const conn = useConnection(key);
  const connected = conn?.live ?? false;
  const onlineCount = connected
    ? Object.keys(conn?.mirror.state?.users ?? {}).length
    : 0;
  // A login that dropped keeps its entry, and its console holds the last
  // thing the server said, so the console stays reachable until it is
  // dismissed or logged out.
  const hasConsole = conn != null;
  return { connected, onlineCount, hasConsole };
}

/**
 * One login in the accounts list: a compact row (username + server, like the login
 * popover) that opens the editor drawer. Editing lives entirely in the drawer.
 */
function AccountListRow({
  account: a,
  servers,
  onOpen,
}: {
  account: LobbyAccount;
  servers: LobbyServer[];
  onOpen: () => void;
}) {
  const { t } = useLingui();
  const server = servers.find((s) => s.id === a.serverId);
  const { connected, onlineCount } = useAccountConnection(a, server);

  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-semibold leading-tight">
            {a.username || t`(no username)`}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {server?.name ?? t`Unknown server`}
          </span>
        </span>
        {connected && (
          <span className="ml-auto flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <span className="size-2 rounded-full bg-emerald-500" aria-hidden />
            <Trans>Connected · {onlineCount} online</Trans>
          </span>
        )}
      </button>
    </li>
  );
}

/**
 * The login drawer. Adding shows {@link AddAccountForm}, which writes nothing
 * until the player presses Add. Editing a saved login (opened by clicking its
 * list row) shows {@link AccountForm}, which saves as the player goes. Same
 * viewport-anchored slide-in as `ConsoleDrawer`.
 */
function AccountDrawer({
  state,
  accounts,
  servers,
  onAdd,
  onChange,
  onRemove,
  onOpenConsole,
  onClose,
}: {
  state: DrawerState<LobbyAccount> | null;
  accounts: LobbyAccount[];
  servers: LobbyServer[];
  onAdd: (a: LobbyAccount) => void;
  onChange: (id: string, patch: Partial<LobbyAccount>) => void;
  onRemove: (a: LobbyAccount) => void;
  onOpenConsole: (serverKey: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const account =
    state?.mode === "edit"
      ? (accounts.find((a) => a.id === state.id) ?? null)
      : null;
  const adding = state?.mode === "add";
  let title = t`New login`;
  if (account) title = account.username.trim() || t`Unnamed login`;
  return (
    <SlideDrawer
      open={adding || account != null}
      title={title}
      onClose={onClose}
    >
      {state?.mode === "add" && (
        <AddAccountForm
          key={state.draft.id}
          draft={state.draft}
          accounts={accounts}
          servers={servers}
          onAdd={onAdd}
          onCancel={onClose}
        />
      )}
      {account && (
        <AccountForm
          key={account.id}
          account={account}
          accounts={accounts}
          servers={servers}
          added={state?.mode === "edit" && state.added === true}
          focusPassword={state?.mode === "edit" && state.focusPassword === true}
          onChange={(patch) => onChange(account.id, patch)}
          onRemove={() => onRemove(account)}
          onOpenConsole={onOpenConsole}
          onDone={onClose}
        />
      )}
    </SlideDrawer>
  );
}

/**
 * The foot of an edit drawer. It says that changes save as the player makes
 * them, confirms the last one, and closes the drawer on Done.
 */
function EditFooter({
  status,
  onDone,
}: {
  status: SaveStatus;
  onDone: () => void;
}) {
  return (
    <footer className="flex items-center gap-3 border-t border-border px-4 py-3">
      <div className="min-w-0 flex-1 space-y-0.5 text-xs leading-snug">
        <p className="text-muted-foreground">
          <Trans>Changes save automatically.</Trans>
        </p>
        <p
          role="status"
          className={cn(
            "flex items-start gap-1",
            status.kind === "saved" && "text-emerald-600 dark:text-emerald-400",
            status.kind === "error" && "text-destructive",
            status.kind === "saving" && "text-muted-foreground",
          )}
        >
          {status.kind === "saved" && (
            <Check className="mt-px size-3.5 shrink-0" aria-hidden />
          )}
          {status.kind === "saving" && <Trans>Saving…</Trans>}
          {(status.kind === "saved" || status.kind === "error") && (
            <span>{status.text}</span>
          )}
        </p>
      </div>
      <Button type="button" size="sm" onClick={onDone}>
        <Trans>Done</Trans>
      </Button>
    </footer>
  );
}

/**
 * Account registration in the same slide-in drawer as the login editor, so the
 * whole Accounts section edits through drawers.
 */
function RegisterDrawer({
  open,
  servers,
  defaultServerId,
  onClose,
}: {
  open: boolean;
  servers: LobbyServer[];
  defaultServerId?: string;
  onClose: () => void;
}) {
  const { t } = useLingui();
  return (
    <SlideDrawer open={open} title={t`Create a new account`} onClose={onClose}>
      <div className="flex-1 overflow-y-auto p-4">
        <RegisterForm
          servers={servers}
          defaultServerId={defaultServerId}
          onSuccess={onClose}
          onCancel={onClose}
        />
      </div>
    </SlideDrawer>
  );
}

/**
 * Password recovery in the same slide-in drawer as registration and the login
 * editor. `onSignIn` is `handleRecoverySignIn`, which opens the account
 * editor on the recovered login so the user can paste the emailed password
 * into the keychain. The form itself never sees or asks for that password.
 */
function RecoveryDrawer({
  open,
  servers,
  onClose,
  onSignIn,
}: {
  open: boolean;
  servers: LobbyServer[];
  onClose: () => void;
  onSignIn: (serverId: string, username: string) => void;
}) {
  const { t } = useLingui();
  return (
    <SlideDrawer open={open} title={t`Recover your password`} onClose={onClose}>
      <div className="flex-1 overflow-y-auto p-4">
        <PasswordRecoveryForm
          servers={servers}
          onSignIn={onSignIn}
          onCancel={onClose}
        />
      </div>
    </SlideDrawer>
  );
}

/**
 * The edit-login drawer's body: server, username and password, channels, and
 * actions. Opening it is a user action, so it is the one place that reads the
 * keychain to check a secret exists (an OS prompt here is expected), and it
 * heals the login's stored `hasSecret` flag with the answer.
 *
 * The username saves when the field loses focus rather than on each keystroke,
 * because the keychain entry is keyed by it. A login with a saved secret has
 * that secret moved to the new name, and the player is asked for the password
 * again if the keychain refuses.
 */
function AccountForm({
  account: a,
  accounts,
  servers,
  added,
  focusPassword,
  onChange,
  onRemove,
  onOpenConsole,
  onDone,
}: {
  account: LobbyAccount;
  accounts: LobbyAccount[];
  servers: LobbyServer[];
  added: boolean;
  focusPassword: boolean;
  onChange: (patch: Partial<LobbyAccount>) => void;
  onRemove: () => void;
  onOpenConsole: (serverKey: string) => void;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const savedStatus: SaveStatus = { kind: "saved", text: t`Saved` };
  const [password, setPassword] = useState("");
  const [usernameInput, setUsernameInput] = useState(a.username);
  const [status, setStatus] = useState<SaveStatus>(
    added ? { kind: "saved", text: t`Login added` } : IDLE,
  );
  // Set while a rename's keychain move is under way, so a second rename
  // cannot start from the name the first is moving away from.
  const renaming = useRef(false);
  const moveServerKeyData = useMoveServerKeyData();
  // Seed from the persisted flag for an instant render, then verify against the
  // keychain. A user opened this drawer, so the (macOS) prompt is expected.
  const [saved, setSaved] = useState<boolean | undefined>(a.hasSecret);
  const server = servers.find((s) => s.id === a.serverId);
  const { connected, onlineCount, hasConsole } = useAccountConnection(
    a,
    server,
  );
  // The button below only shows while `hasConsole`, which needs `server`
  // resolved (see `useAccountConnection`), so this is non-null whenever it
  // is clickable.
  const accountKey = server ? serverKeyFor(server, a.username) : null;

  // Latest patcher behind a ref so the probe effect keys only on the identity
  // fields (a fresh `onChange` closure each render must not re-fire the probe).
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const { serverId, username, hasSecret } = a;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `hasSecret` is the probe's answer, not a trigger. Keying on it would re-fire after the heal.
  useEffect(() => {
    lsGetCredential({ serverId, username })
      .then(({ secret }) => {
        const exists = secret != null;
        setSaved(exists);
        if (hasSecret !== exists) onChangeRef.current({ hasSecret: exists });
      })
      .catch(() => {});
  }, [serverId, username]);

  const rename = async (next: LoginIdentity) => {
    const from = { serverId: a.serverId, username: a.username };
    if (
      renaming.current ||
      (next.serverId === from.serverId && next.username === from.username)
    ) {
      return;
    }
    if (next.username === "") {
      setUsernameInput(a.username);
      setStatus({ kind: "error", text: t`A login needs a username.` });
      return;
    }
    if (loginTaken(accounts, next, a.id)) {
      setUsernameInput(a.username);
      setStatus({ kind: "error", text: t`You already have this login.` });
      return;
    }
    renaming.current = true;
    setStatus({ kind: "saving" });
    let moved = false;
    let lost = false;
    if (saved !== false) {
      try {
        moved = await moveCredential(from, next);
      } catch {
        lost = true;
      }
    }
    // The username and/or server just changed, which changes this login's
    // server key, so its auto-join channels, favourites, ignores and notes
    // need to move with it (issue #2930).
    const oldServer = servers.find((s) => s.id === from.serverId);
    const newServer = servers.find((s) => s.id === next.serverId);
    if (oldServer && newServer) {
      moveServerKeyData(
        serverKeyFor(oldServer, from.username),
        serverKeyFor(newServer, next.username),
      );
    }
    onChange({ ...next, hasSecret: moved });
    setSaved(moved);
    renaming.current = false;
    setStatus(
      lost
        ? {
            kind: "error",
            text: t`Coilbox could not move the saved password to the new name. Enter the password again.`,
          }
        : savedStatus,
    );
  };

  const savePassword = () => {
    if (password === "") return;
    setStatus({ kind: "saving" });
    lsStoreCredential({
      serverId: a.serverId,
      username: a.username,
      secret: password,
    })
      .then(() => {
        setSaved(true);
        onChange({ hasSecret: true });
        setStatus({ kind: "saved", text: t`Password saved` });
      })
      .catch(() => {
        setSaved(false);
        onChange({ hasSecret: false });
        setStatus({
          kind: "error",
          text: t`Coilbox could not save the password to your keychain.`,
        });
      });
  };

  const accountName = a.username || t`login`;
  const removeLabel = t`Remove ${accountName}`;

  const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") e.currentTarget.blur();
  };

  return (
    <>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {hasConsole && (
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <span
                className={cn(
                  "size-2 rounded-full",
                  connected ? "bg-emerald-500" : "bg-destructive",
                )}
                aria-hidden
              />
              {connected ? (
                <Trans>Connected · {onlineCount} online</Trans>
              ) : (
                <Trans>Disconnected</Trans>
              )}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              onClick={() => accountKey && onOpenConsole(accountKey)}
              aria-label={t`Open protocol console`}
            >
              <Terminal />
            </Button>
          </div>
        )}
        <Field label={t`Server`}>
          <OptionSelect
            value={a.serverId}
            onValueChange={(v) =>
              void rename({ serverId: v, username: a.username })
            }
            options={serverOptions(servers)}
            placeholder={t`Select a server`}
          />
        </Field>
        <Field label={t`Username`}>
          <Input
            value={usernameInput}
            onChange={(e) => setUsernameInput(e.target.value)}
            onBlur={() =>
              void rename({
                serverId: a.serverId,
                username: usernameInput.trim(),
              })
            }
            onKeyDown={blurOnEnter}
            readOnly={status.kind === "saving"}
            {...identifierFieldProps}
          />
        </Field>
        {serverProtocol(server ?? {}) === "tachyon" ? (
          <TachyonSignIn
            account={a}
            server={server}
            signedIn={saved}
            onChanged={(exists) => {
              setSaved(exists);
              onChange({ hasSecret: exists });
              setStatus({
                kind: "saved",
                text: exists ? t`Signed in` : t`Signed out`,
              });
            }}
          />
        ) : (
          <Field
            label={t`Password`}
            hint={
              saved == null
                ? undefined
                : saved
                  ? t`Saved in keychain`
                  : t`Not set`
            }
          >
            <Input
              autoFocus={focusPassword}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onBlur={savePassword}
              onKeyDown={blurOnEnter}
              placeholder={saved ? t`•••••••• (saved)` : ""}
              {...identifierFieldProps}
            />
          </Field>
        )}
        {/* A login with nothing in the keychain cannot connect unattended, so it
            cannot be ticked. One already ticked stays editable, so losing the
            password never leaves a tick that cannot be cleared. */}
        <CheckField
          label={t`Connect on startup`}
          hint={
            saved === false
              ? t`Save a password first. Coilbox cannot log in at startup without one.`
              : t`Log in with this account every time Coilbox starts.`
          }
          checked={a.connectOnStartup === true}
          onChange={(v) => {
            onChange({ connectOnStartup: v });
            setStatus(savedStatus);
          }}
          disabled={saved === false && !a.connectOnStartup}
        />
        {/* A Tachyon server has no named channels, so there is nothing to auto-join
            (see `docs/internal/tachyon-protocol.md`). */}
        {server &&
          serverProtocol(server) !== "tachyon" &&
          a.username.trim() !== "" && (
            <AutojoinChannels serverKey={serverKeyFor(server, a.username)} />
          )}
        {accountKey && <ClaimHubPage serverKey={accountKey} />}
        <div className="border-t border-border pt-3">
          <Button
            variant="outline"
            size="sm"
            onClick={onRemove}
            aria-label={removeLabel}
          >
            <Trash2 /> <Trans>Remove login</Trans>
          </Button>
        </div>
      </div>
      <EditFooter status={status} onDone={onDone} />
    </>
  );
}

/**
 * The Tachyon half of the login editor, in place of the password field.
 *
 * There is nothing to type. The user signs in on the server's own page in their
 * browser and Coilbox keeps what comes back, so the username here is a label for
 * the login rather than a credential, and it has to be set before signing in
 * because it is half the key the token is stored under.
 *
 * Signing out forgets the stored token. That is all a client can do, because the
 * server offers no revocation endpoint (see `docs/internal/tachyon-protocol.md`).
 */
function TachyonSignIn({
  account: a,
  server,
  signedIn,
  onChanged,
}: {
  account: LobbyAccount;
  server: LobbyServer | undefined;
  /** Whether a sign-in is stored, or undefined while that is still unknown. */
  signedIn: boolean | undefined;
  onChanged: (signedIn: boolean) => void;
}) {
  const { t } = useLingui();
  const { signIn, busyKeys } = useMultiplayer();
  const [error, setError] = useState<string | null>(null);
  const named = a.username.trim() !== "";
  // Scoped to this login's own key, not the store-wide `busy`, so signing in
  // or out on one account does not grey out another's controls (issue #2846).
  const busy = server != null && busyKeys.has(serverKeyFor(server, a.username));

  const run = async (action: Promise<unknown>, outcome: boolean) => {
    setError(null);
    try {
      await action;
      onChanged(outcome);
    } catch (e) {
      setError(describeError(e));
    }
  };

  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium leading-none">
        <Trans>Sign-in</Trans>
      </span>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={busy || server == null || !named}
          onClick={() => {
            if (server) void run(signIn(server, a.username), true);
          }}
        >
          <ExternalLink />
          {signedIn ? t`Sign in again` : t`Sign in with your browser`}
        </Button>
        {signedIn && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              void run(
                mpTachyonSignOut({
                  serverId: a.serverId,
                  username: a.username,
                }),
                false,
              )
            }
          >
            <Trans>Sign out</Trans>
          </Button>
        )}
      </div>
      <span className="text-xs leading-snug text-muted-foreground">
        {!named
          ? t`Give this login a username first, so the sign-in has something to belong to.`
          : signedIn == null
            ? t`Checking whether you are signed in.`
            : signedIn
              ? t`Signed in. Coilbox holds a token for this login, not a password.`
              : t`This server has no password. Signing in opens its own page in your browser.`}
      </span>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  );
}

/**
 * Servers the hub lists that the player has not added. Each row has the hub's
 * icon, description and games, a button that adds it as a custom server, and a
 * link to its page on the hub.
 */
function DiscoverServers({
  servers,
  hubUrl,
  onAdd,
}: {
  servers: HubLobbyServer[];
  hubUrl: string;
  onAdd: (server: HubLobbyServer) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">
        <Trans>Discover servers</Trans>
      </h3>
      <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
        {servers.map((hub) => {
          const page =
            hub.page && isHubOrigin(hub.page, hubUrl) ? hub.page : null;
          const games = hub.games.map((g) => g.name).join(", ");
          return (
            <li
              key={hub.slug}
              className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-2.5 text-sm"
            >
              <div className="flex min-w-0 grow basis-40 flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <LobbyServerIcon
                    url={hubIconUrl(hub.icon, hubUrl, assetCdnBase())}
                  />
                  <span className="min-w-0 truncate font-medium">
                    {hub.name}
                  </span>
                </div>
                {hub.description && (
                  <p className="line-clamp-3 whitespace-pre-line text-xs text-muted-foreground">
                    {hub.description}
                  </p>
                )}
                {games && (
                  <p className="truncate text-xs text-muted-foreground">
                    <Trans>Games: {games}</Trans>
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {page && (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={t`Open ${hub.name} on the hub`}
                    onClick={() => openUrl(page).catch(() => {})}
                  >
                    <ExternalLink /> <Trans>Hub page</Trans>
                  </Button>
                )}
                <Button
                  size="sm"
                  aria-label={t`Add ${hub.name}`}
                  onClick={() => onAdd(hub)}
                >
                  <Plus /> <Trans>Add</Trans>
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Asks before a hub server whose address has a self-signed certificate is added.
 * Allowing adds it with `allowSelfSigned` on. Cancelling adds nothing.
 */
function SelfSignedDrawer({
  server,
  onAllow,
  onClose,
}: {
  server: HubLobbyServer | null;
  onAllow: (server: HubLobbyServer) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  // Kept after closing, so the text does not blank while the drawer slides out.
  const last = useRef(server);
  if (server) last.current = server;
  const name = last.current?.name ?? "";
  return (
    <SlideDrawer open={server != null} title={t`Add ${name}`} onClose={onClose}>
      <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
        <p>
          <Trans>
            {name} uses a self-signed certificate. Coilbox will connect without
            checking it, so it cannot tell this server from one pretending to be
            it.
          </Trans>
        </p>
      </div>
      <footer className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => server && onAllow(server)}
        >
          <Plus /> <Trans>Allow and add</Trans>
        </Button>
      </footer>
    </SlideDrawer>
  );
}

/**
 * One row in the server list, for every kind of entry. A custom server passes
 * `onOpen` and so renders as a button into its editor drawer. A built-in and the
 * profile's official server pass nothing and are inert, because changing either
 * takes a code or `profile.json` change rather than a click.
 */
function ServerListRow({
  server: s,
  catalog,
  onOpen,
}: {
  server: LobbyServer;
  /** The whole list, so a built-in that shares a hub server with another keeps its own name. */
  catalog: LobbyServer[];
  onOpen?: () => void;
}) {
  const { t, i18n } = useLingui();
  const look = useLobbyServerLook()(s, catalog);
  const notice = serverNotice(i18n, s.notice);
  // `shrink-0` matters: without it a long server name squeezes the badges until
  // their own text wraps mid-word.
  const tag =
    "shrink-0 whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground";
  const body = (
    <>
      <div className="flex items-center gap-2">
        <LobbyServerIcon url={look?.iconUrl} />
        <span className="min-w-0 truncate font-medium">
          {look?.name || s.host || t`New server`}
        </span>
        {s.tls && <span className={tag}>TLS</span>}
        {s.alpha && (
          // Deliberately not the muted `tag` the neighbours use: this one is a
          // warning, so it reads the same here as in the login list.
          <span
            className={cn(
              tag,
              "border border-destructive/40 bg-destructive/15 text-destructive",
            )}
          >
            <Trans>Alpha</Trans>
          </span>
        )}
        {s.beta && (
          <span
            className={cn(
              tag,
              "bg-amber-500/15 text-amber-700 dark:text-amber-400",
            )}
          >
            <Trans>Beta</Trans>
          </span>
        )}
        {s.official ? (
          <span
            className={cn(
              tag,
              "ml-auto bg-primary/15 font-medium text-primary",
            )}
          >
            <Trans>Official</Trans>
          </span>
        ) : (
          // Most servers ship with Coilbox, so only the player's own are marked.
          !s.builtin && (
            <span className={cn(tag, "ml-auto")}>
              <Trans>Custom</Trans>
            </span>
          )
        )}
      </div>
      <div className="truncate font-mono text-xs text-muted-foreground">
        {s.host ? `${s.host}:${s.port}` : t`No address yet`}
      </div>
      {notice && (
        <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {notice}
        </p>
      )}
    </>
  );

  const shell = "px-4 py-2.5 text-sm";
  return (
    <li>
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            shell,
            "block w-full text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          )}
        >
          {body}
        </button>
      ) : (
        <div className={shell}>{body}</div>
      )}
    </li>
  );
}

/**
 * The custom server drawer, in the same slide-in as the login drawer. Adding
 * edits a draft that is written only on Add, and editing saves as the player
 * goes. Built-ins never reach it.
 */
function ServerDrawer({
  state,
  servers,
  onAdd,
  onChange,
  onRemove,
  onSignIn,
  onRegister,
  onClose,
}: {
  state: DrawerState<LobbyServer> | null;
  servers: LobbyServer[];
  onAdd: (s: LobbyServer) => void;
  onChange: (id: string, patch: Partial<LobbyServer>) => void;
  onRemove: (s: LobbyServer) => void;
  onSignIn: (serverId: string) => void;
  onRegister: (serverId: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const server =
    state?.mode === "edit"
      ? (servers.find((s) => s.id === state.id) ?? null)
      : null;
  const adding = state?.mode === "add";
  let title = t`New server`;
  if (server) title = server.name.trim() || server.host || t`Unnamed server`;
  return (
    <SlideDrawer
      open={adding || server != null}
      title={title}
      onClose={onClose}
    >
      {state?.mode === "add" && (
        <AddServerForm
          key={state.draft.id}
          draft={state.draft}
          onAdd={onAdd}
          onCancel={onClose}
        />
      )}
      {server && (
        <CustomServerForm
          key={server.id}
          server={server}
          added={state?.mode === "edit" && state.added === true}
          offer={
            state?.mode === "edit" && state.offer === true
              ? {
                  onSignIn: () => onSignIn(server.id),
                  onRegister: () => onRegister(server.id),
                }
              : undefined
          }
          onChange={(patch) => onChange(server.id, patch)}
          onRemove={() => onRemove(server)}
          onDone={onClose}
        />
      )}
    </SlideDrawer>
  );
}

/** The add-server drawer's body. Nothing is written until the player presses Add. */
function AddServerForm({
  draft: initial,
  onAdd,
  onCancel,
}: {
  draft: LobbyServer;
  onAdd: (s: LobbyServer) => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState(initial);
  const ready = draft.host.trim() !== "" && validPort(draft.port);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    onAdd({
      ...draft,
      name: draft.name.trim(),
      host: draft.host.trim(),
      mapServiceUrl: draft.mapServiceUrl?.trim() || undefined,
    });
  };

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        <p className="text-xs leading-snug text-muted-foreground">
          <Trans>Nothing is saved until you add the server.</Trans>
        </p>
        <ServerFields
          server={draft}
          onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        />
      </div>
      <AddFooter label={t`Add server`} disabled={!ready} onCancel={onCancel} />
    </form>
  );
}

/** The edit-server drawer's body. Each change saves straight away and says so. */
function CustomServerForm({
  server: s,
  added,
  offer,
  onChange,
  onRemove,
  onDone,
}: {
  server: LobbyServer;
  added: boolean;
  /** Set for a server just found on the hub: buttons to sign in or register on it. */
  offer?: { onSignIn: () => void; onRegister: () => void };
  onChange: (patch: Partial<LobbyServer>) => void;
  onRemove: () => void;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const savedStatus: SaveStatus = { kind: "saved", text: t`Saved` };
  const [status, setStatus] = useState<SaveStatus>(
    added ? { kind: "saved", text: t`Server added` } : IDLE,
  );
  // Set while the Port field holds something that is not a port, which is not
  // saved. The server keeps the port it had.
  const [badPort, setBadPort] = useState(false);
  const serverName = s.name || s.host || t`server`;
  const removeLabel = t`Remove ${serverName}`;
  return (
    <>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {offer && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2.5">
            <Button type="button" size="sm" onClick={offer.onSignIn}>
              <Plus /> <Trans>Add login</Trans>
            </Button>
            {/* A Tachyon server has no account for Coilbox to create. */}
            {serverProtocol(s) !== "tachyon" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={offer.onRegister}
              >
                <UserPlus /> <Trans>Register</Trans>
              </Button>
            )}
          </div>
        )}
        <ServerFields
          server={s}
          onChange={(patch) => {
            if (patch.port !== undefined) {
              const valid = validPort(patch.port);
              setBadPort(!valid);
              if (!valid) return;
            }
            onChange(patch);
            setStatus(savedStatus);
          }}
        />
        <div className="border-t border-border pt-3">
          <Button
            variant="outline"
            size="sm"
            onClick={onRemove}
            aria-label={removeLabel}
          >
            <Trash2 /> <Trans>Remove server</Trans>
          </Button>
        </div>
      </div>
      <EditFooter
        status={
          badPort
            ? { kind: "error", text: t`Enter a port from 1 to 65535.` }
            : status
        }
        onDone={onDone}
      />
    </>
  );
}

/** One custom server's fields. Usernames and passwords belong to logins, not here. */
function ServerFields({
  server: s,
  onChange,
}: {
  server: LobbyServer;
  onChange: (patch: Partial<LobbyServer>) => void;
}) {
  const { t } = useLingui();
  // The text as typed, so an emptied field stays empty rather than showing 0.
  const [port, setPort] = useState(String(s.port));
  return (
    <>
      <Field label={t`Name`}>
        <Input
          value={s.name}
          onChange={(e) => onChange({ name: e.target.value })}
          placeholder={t`My server`}
        />
      </Field>
      <div className="grid grid-cols-3 gap-2">
        <Field
          label={t({ message: "Host", context: "server address" })}
          className="col-span-2"
        >
          <Input
            value={s.host}
            onChange={(e) => onChange({ host: e.target.value })}
            placeholder="lobby.example.org"
            className="font-mono text-xs"
            {...identifierFieldProps}
          />
        </Field>
        <Field label={t`Port`}>
          <Input
            type="number"
            min={1}
            max={65535}
            value={port}
            onChange={(e) => {
              setPort(e.target.value);
              onChange({ port: Number(e.target.value) });
            }}
          />
        </Field>
      </div>
      <div className="flex flex-col gap-2">
        <CheckField
          label={t`Use TLS`}
          checked={s.tls}
          onChange={(v) => onChange({ tls: v })}
        />
        {s.tls && (
          <Field
            label={t`TLS mode`}
            hint={t`uberserver upgrades in-band on its plain port. teiserver's 8201 is encrypted from the first byte.`}
          >
            <OptionSelect
              value={s.tlsStyle ?? "stls"}
              onValueChange={(v) => onChange({ tlsStyle: v as TlsStyle })}
              options={[
                { value: "stls", label: t`Upgrade with STLS` },
                { value: "direct", label: t`Direct (TLS from the first byte)` },
              ]}
            />
          </Field>
        )}
        <CheckField
          label={t`Allow self-signed certificate`}
          hint={t`uberserver ships one; teiserver does not.`}
          checked={s.allowSelfSigned}
          onChange={(v) => onChange({ allowSelfSigned: v })}
        />
      </div>
      <Field
        label={t`Map service URL`}
        hint={
          s.mapServiceUrl && !readMapServiceUrl(s.mapServiceUrl)
            ? t`This is not an http or https address.`
            : undefined
        }
      >
        <Input
          type="url"
          value={s.mapServiceUrl ?? ""}
          onChange={(e) =>
            onChange({ mapServiceUrl: e.target.value || undefined })
          }
          placeholder="http://maps.example.org/find"
          className="font-mono text-xs"
          {...identifierFieldProps}
        />
      </Field>
    </>
  );
}
