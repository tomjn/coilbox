import { Trans, useLingui } from "@lingui/react/macro";
import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { useHubAccount } from "@/hub/account";
import {
  COULD_NOT_CHECK,
  SignInButton,
  TryAgainButton,
} from "./AccountControl";

/**
 * What a drawer that sends something to the hub shows: its contents to somebody
 * signed in, and the sign in to anybody else.
 */
export function SignedInOnly({
  hubUrl,
  children,
}: {
  hubUrl: string;
  /** `problem` is set when a sign-in worked and was not kept. */
  children: (problem: string | null) => ReactNode;
}) {
  const { i18n } = useLingui();
  const account = useHubAccount(hubUrl);

  if (account.loading) {
    return (
      <div role="status" className="flex justify-center p-4">
        <Loader2 className="size-5 motion-safe:animate-spin" aria-hidden />
        <span className="sr-only">
          <Trans>Checking whether you are signed in.</Trans>
        </span>
      </div>
    );
  }
  if (!account.signedIn) {
    return (
      <div className="flex flex-col items-start gap-2 p-4">
        <p className="text-sm">
          {account.unknown ? (
            i18n._(COULD_NOT_CHECK)
          ) : (
            <Trans>Not signed in</Trans>
          )}
        </p>
        {account.problem && (
          <p className="text-xs text-destructive">{account.problem}</p>
        )}
        <div className="flex gap-2">
          {account.unknown && <TryAgainButton onRecheck={account.recheck} />}
          <SignInButton
            hubUrl={hubUrl}
            busy={account.busy}
            onSignIn={account.signIn}
          />
        </div>
      </div>
    );
  }
  return children(account.problem);
}
