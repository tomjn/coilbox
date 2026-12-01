import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { useState } from "react";
import { openExternal } from "@/home/navItem";
import { useHubAccount } from "@/hub/account";
import { useTrustedHubUrl } from "@/hub/config";
import {
  claimPlayerPage,
  lobbyAccountNumber,
  type PlayerClaimResult,
} from "@/hub/playerClaim";
import { useConnection } from "../../../multiplayer/store";
import { lobbyServerOfKey } from "../../hostForms";

/**
 * "Claim my hub player page" for the login a lobby connection is signed in as
 * (issue #5580). Offered only while the hub and this lobby server are both
 * signed in, and only for the account the server itself named as ours, never
 * for a name typed into the form: the hub cannot check a lobby sign-in and takes
 * Coilbox's word for it.
 *
 * The result is not remembered. The hub answers a repeat claim with where the
 * claim stands and changes nothing, so pressing again is how it is asked.
 */
export function ClaimHubPage({ serverKey }: { serverKey: string }) {
  const hubUrl = useTrustedHubUrl();
  const connection = useConnection(serverKey);
  const state = connection?.mirror.state ?? null;
  const lobby = lobbyServerOfKey(serverKey);
  const me = state?.myUsername ? state.users[state.myUsername] : undefined;
  const account = lobbyAccountNumber(me?.userId);

  if (!hubUrl || !connection?.live || connection.direct || !lobby || !account) {
    return null;
  }
  return (
    <ClaimControl
      // A different hub, server or account is a different claim, so an earlier
      // result must not carry over to it.
      key={`${hubUrl}|${lobby.host}:${lobby.port}|${account}`}
      hubUrl={hubUrl}
      claim={{ host: lobby.host, port: lobby.port, account }}
    />
  );
}

function ClaimControl({
  hubUrl,
  claim,
}: {
  hubUrl: string;
  claim: { host: string; port: number; account: number };
}) {
  const { t } = useLingui();
  const hub = useHubAccount(hubUrl);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PlayerClaimResult | null>(null);

  if (!hub.signedIn) return null;

  const press = async () => {
    setBusy(true);
    try {
      setResult(await claimPlayerPage(hubUrl, claim));
    } finally {
      setBusy(false);
    }
  };

  const page = result && result.kind !== "refused" ? result.page : null;
  let line: string | null = null;
  if (result?.kind === "claimed") line = t`Claimed. This is your hub page.`;
  if (result?.kind === "waiting") {
    line = t`Waiting for a moderator to approve this claim.`;
  }
  if (result?.kind === "refused") line = result.reason;

  return (
    <div className="space-y-2 border-t border-border pt-3">
      {result?.kind !== "claimed" && (
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void press()}
        >
          {t`Claim my hub player page`}
        </Button>
      )}
      {line && (
        <p
          role="status"
          className={
            result?.kind === "refused"
              ? "text-xs text-destructive"
              : "text-xs text-muted-foreground"
          }
        >
          {line}
        </p>
      )}
      {page && (
        <Button variant="outline" size="sm" onClick={() => openExternal(page)}>
          {t`Open the page and its privacy settings`}
        </Button>
      )}
    </div>
  );
}
