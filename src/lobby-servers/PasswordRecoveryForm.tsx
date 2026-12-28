import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { describeError } from "@/i18n/uiError";
import { identifierFieldProps } from "@/lib/identifierField";
import { isWebAddress } from "../multiplayer/linkEnd";
import { serverKeyFor, useMultiplayer } from "../multiplayer/store";
import { type LobbyServer, serverProtocol } from "./config";

/**
 * Recover a forgotten password on a lobby server. Drives the backend
 * `recoverPassword` / `submitRecoveryCode` handshake, which ends one of two
 * ways depending on which server family answers.
 *
 * uberserver emails an 8 digit code, takes it back, generates a new password,
 * emails that too, and tells us the account's username - the one moment the
 * protocol answers a question a locked-out user usually cannot answer either.
 * teiserver has no in-lobby recovery at all and hands back the address of its
 * own web page instead. Only TASServer-protocol servers are offered here:
 * Zero-K and Tachyon have no recovery command in their protocols at all.
 */
export function PasswordRecoveryForm({
  servers,
  onSignIn,
  onCancel,
}: {
  servers: LobbyServer[];
  onSignIn: (serverId: string, username: string) => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const { recoverPassword, submitRecoveryCode, cancelRecovery, busyKeys } =
    useMultiplayer();
  const recoverable = servers.filter((s) => serverProtocol(s) === "tasserver");
  const [serverId, setServerId] = useState(recoverable[0]?.id ?? "");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<"email" | "code" | "redirected" | "done">(
    "email",
  );
  const [serverKey, setServerKey] = useState<string | null>(null);
  const [redirectUrl, setRedirectUrl] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selected = recoverable.find((s) => s.id === serverId);
  const serverName = selected?.name ?? "";
  // Scoped to the account each stage targets, not the store-wide `busy`, so
  // recovering one account does not grey out another's controls (issue
  // #2846). The email stage doesn't have a `serverKey` yet (that's what
  // `recoverPassword` returns), so it derives the same key from the form.
  const emailStageBusy =
    selected != null && busyKeys.has(serverKeyFor(selected, email.trim()));
  const codeStageBusy = serverKey != null && busyKeys.has(serverKey);

  // Close an abandoned recovery connection on unmount. Only the "code" stage
  // ever leaves one open (`recoverPassword`'s `codeSent` outcome), so a ref
  // tracks the latest stage/serverKey for the cleanup below to read - the
  // effect itself only runs once, on mount, and its own closure would
  // otherwise see the stage "email" was in when it first ran. When the code is
  // sent after the unmount, `submitEmail` closes the connection.
  const stageRef = useRef(stage);
  const serverKeyRef = useRef(serverKey);
  stageRef.current = stage;
  serverKeyRef.current = serverKey;
  const unmountedRef = useRef(false);
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (stageRef.current === "code" && serverKeyRef.current) {
        void cancelRecovery(serverKeyRef.current);
      }
    };
  }, [cancelRecovery]);

  const customLabel = (name: string) => t`${name} (custom)`;

  const submitEmail = async (e: FormEvent) => {
    e.preventDefault();
    const server = selected;
    if (!server) {
      setError(t`Select a server.`);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const start = await recoverPassword(server, email.trim());
      if (start.kind === "codeSent") {
        if (unmountedRef.current) {
          void cancelRecovery(start.serverKey);
          return;
        }
        setServerKey(start.serverKey);
        setStage("code");
      } else {
        setRedirectUrl(start.url);
        setStage("redirected");
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!serverKey) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await submitRecoveryCode(serverKey, code.trim());
      setUsername(result.username);
      setStage("done");
    } catch (err) {
      // A wrong code leaves the connection open for uberserver's remaining
      // attempts, so the stage stays "code" and the field stays open for a
      // retry rather than resetting to the email step.
      setError(describeError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const cancelCode = () => {
    if (serverKey) void cancelRecovery(serverKey);
    onCancel();
  };

  // The server closed the connection instead of answering, which is how a good
  // code ends on uberserver (see `submitRecoveryCode`). The email it sends names
  // the account, so that is where to look.
  if (stage === "done" && !username) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm">
          <Trans>
            Check your email. The server usually closes the connection like this
            once it has reset your password, and it emails you the new password
            with your username.
          </Trans>
        </p>
        <p className="text-xs text-muted-foreground">
          <Trans>If nothing arrives, start again and ask for a new code.</Trans>
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" onClick={onCancel}>
            <Trans>Close</Trans>
          </Button>
        </div>
      </div>
    );
  }

  if (stage === "done" && username) {
    return (
      <div className="flex flex-col gap-3">
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            <Trans>Username</Trans>
          </p>
          <p className="text-lg font-semibold">{username}</p>
        </div>
        <p className="text-sm text-muted-foreground">
          <Trans>A new password has been emailed to you.</Trans>
        </p>
        <p className="text-xs text-muted-foreground">
          <Trans>
            Save it in Coilbox, then replace it with one of your own in
            Settings, Account.
          </Trans>
        </p>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => onSignIn(serverId, username)}
          >
            <Trans>Save your new password</Trans>
          </Button>
        </div>
      </div>
    );
  }

  if (stage === "redirected" && redirectUrl) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          {selected ? (
            <Trans>
              {serverName} does not offer password recovery in Coilbox. Reset it
              on the server's own page instead:
            </Trans>
          ) : (
            <Trans>
              This server does not offer password recovery in Coilbox. Reset it
              on the server's own page instead:
            </Trans>
          )}
        </p>
        <p className="break-all text-sm font-medium">
          <bdi dir="ltr">{redirectUrl}</bdi>
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>
            <Trans>Close</Trans>
          </Button>
          {isWebAddress(redirectUrl) && (
            <Button
              type="button"
              size="sm"
              onClick={() => void openUrl(redirectUrl)}
            >
              <Trans>Open</Trans>
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (stage === "code") {
    return (
      <form onSubmit={submitCode} className="flex flex-col gap-3">
        {/* The hint sits outside `Field` rather than in its `hint` slot: that
            slot renders inside the same <label> as the input, and a getByLabelText
            lookup for "Code" would then have to match the hint text too. */}
        <p className="text-xs text-muted-foreground">
          <Trans>
            Check your email for the 8 digit code. Three wrong tries locks this
            request.
          </Trans>
        </p>
        <Field label={t`Code`}>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="one-time-code"
            {...identifierFieldProps}
          />
        </Field>
        {error && <p className="text-xs text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={cancelCode}
            disabled={submitting}
          >
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={submitting || codeStageBusy || code.trim() === ""}
          >
            {submitting ? t`Resetting…` : t`Reset password`}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={submitEmail} className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        <Trans>
          Enter the email address on your account. The server sends a recovery
          code to it.
        </Trans>
      </p>
      <Field label={t`Server`}>
        <OptionSelect
          value={serverId}
          onValueChange={setServerId}
          options={recoverable.map((s) => ({
            value: s.id,
            label: s.builtin ? s.name : customLabel(s.name || s.host),
          }))}
          placeholder={t`Select a server`}
        />
      </Field>
      <Field label={t`Email`}>
        <Input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="off"
          {...identifierFieldProps}
        />
      </Field>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCancel}
          disabled={submitting}
        >
          <Trans>Cancel</Trans>
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={
            serverId === "" ||
            email.trim() === "" ||
            submitting ||
            emailStageBusy
          }
        >
          {submitting ? t`Sending…` : t`Send code`}
        </Button>
      </div>
    </form>
  );
}
