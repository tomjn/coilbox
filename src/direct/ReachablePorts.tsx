import { t } from "@lingui/core/macro";
import { useLingui as useLocale } from "@lingui/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { CircleCheck, CircleX, Info, Loader2 } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { Details, ResultCard, Verdict } from "@/components/ResultCard";
import { Checkbox } from "@/components/ui/checkbox";
import { CopyButton } from "./CopyButton";
import {
  type DirectReachability,
  type DirectTransport,
  isReachabilityProblem,
  joinAddress,
  methodLabel,
  reachabilityState,
} from "./reachability";
import { type PortSpec, useReachablePorts } from "./useReachablePorts";

/**
 * "Open ports on my router": the toggle that asks the host's router to open the
 * ports, and the answer, in the place they asked.
 *
 * Named for what it does. It used to be "Reachable over the internet", which
 * read as though unticking it kept a battle off the internet. It never did. An
 * unticked host is still advertised at their own address, with nobody having
 * checked that anybody can reach it.
 *
 * Off by default in a LAN room, which needs none of it, and the join approval
 * toggle next to it is off for the same reason. The lobby hosting form has no
 * toggle at all and checks through `always`, because a battle on a lobby server
 * only works if the internet can reach the game port, and without the check the
 * relay is never reached either. That form hands the port back when it is
 * closed without hosting, so opening it to look costs nothing.
 *
 * The answer appears here rather than as a toast because failure is the normal
 * outcome and the way out of it is a set of instructions with two port numbers
 * in. A host who has just ticked a box is looking at the box.
 *
 * Ports are not closed when this unmounts. They outlive the form: the point is
 * that they are still open once the host is in their battle room. See
 * {@link useReachablePorts}.
 */
export function ReachablePorts({
  form,
  ports,
  help,
  onReport,
  always = false,
  relayWillCarry = false,
  onCheckingChange,
}: {
  /** The form this is in, from `usePortsUntilHosted`. */
  form: string;
  /** The ports to open, or null to close what this opened. The caller builds
   *  this from its own port fields, so a host who moves their room takes the
   *  mapping with them. */
  ports: PortSpec[] | null;
  /** What ticking this does, in the caller's own terms. The two host paths open
   *  a different number of ports for different reasons. With `always` there is
   *  nothing to tick, so it is only for a note the card cannot give. */
  help?: string;
  /** Hear what the router and the internet said, so the form above can pick a
   *  hosting route from it (issue #2020). Null while this is switched off,
   *  which is a route decision in its own right: nothing was measured.
   *
   *  Must keep the same identity between renders, or this notifies on every
   *  one. A `useState` setter is the intended argument. */
  onReport?: (report: DirectReachability | null) => void;
  /** Check without asking, and show no toggle. For a form with no reason not
   *  to check, which is the lobby hosting form: a battle on a lobby server only
   *  works if the internet can reach the game port, and the check is the only
   *  evidence the route ladder has. Left out, the toggle is there and starts
   *  off. */
  always?: boolean;
  /** The battle goes through the server's relay when nothing opens, so a
   *  refusal is not a fault to draw in red. The ways to fix it are still shown,
   *  because a direct game has the better ping. */
  relayWillCarry?: boolean;
  /** Hear whether the check is still running, so the form can hold its submit
   *  button until there is an answer to pick a route from. Must keep the same
   *  identity between renders, like `onReport`. */
  onCheckingChange?: (checking: boolean) => void;
}) {
  const [ticked, setTicked] = useState(false);
  const enabled = always || ticked;
  const net = useReachablePorts(form, enabled ? ports : null);

  useEffect(() => {
    onReport?.(net.report);
  }, [net.report, onReport]);

  // The same test the answer below uses to show it is still looking, so the
  // form and the panel cannot disagree about whether there is an answer yet.
  const checking =
    enabled && ports !== null && (net.busy || (!net.report && !net.error));
  useEffect(() => {
    onCheckingChange?.(checking);
  }, [checking, onCheckingChange]);

  // Nothing to answer with no ports asked for, which is a form that has decided
  // it does not need the router at all.
  const answer = enabled && ports !== null && (
    <Answer
      busy={net.busy}
      error={net.error}
      report={net.report}
      relayWillCarry={relayWillCarry}
      asked={ports}
    />
  );

  if (always) {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">
          <Trans>Game port</Trans>
        </span>
        {help && <span className="text-xs text-muted-foreground">{help}</span>}
        {answer}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the Checkbox control (implicit label association) */}
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          checked={ticked}
          onCheckedChange={(checked) => setTicked(checked === true)}
          className="mt-0.5"
        />
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">
            <Trans>Open ports on my router</Trans>
          </span>
          <span className="text-xs text-muted-foreground">{help}</span>
        </span>
      </label>

      {/* Indented under the checkbox's words, which are what it answers. */}
      {answer && <div className="pl-6">{answer}</div>}
    </div>
  );
}

/**
 * What the check found, as one card: a verdict that reads at a glance, the one
 * thing to do about it when there is something, and the router's own reply
 * folded away for whoever is writing a bug report.
 *
 * The verdict never names a router as the cause of a refusal. Coilbox saw two
 * requests go unanswered, which is also what a machine with no router at all
 * looks like (issue #2114). A machine on its own public address is told it can
 * be reached without a word about routers, because it has none (issue #2054).
 */
function Answer({
  busy,
  error,
  report,
  relayWillCarry,
  asked,
}: {
  busy: boolean;
  error: string | null;
  report: DirectReachability | null;
  relayWillCarry: boolean;
  /** The ports being asked for, named while the check runs. */
  asked: PortSpec[] | null;
}) {
  // Subscribes to the language, since readout and the helpers in reachability.ts
  // read it when called.
  useLocale();
  if (busy || (!report && !error)) {
    return (
      <ResultCard tone="quiet" role="status">
        <Verdict
          icon={
            <Loader2 className="size-3.5 shrink-0 motion-safe:animate-spin" />
          }
        >
          {asked && asked.length > 0 ? (
            <Trans>
              Asking your router to open <Ports ports={asked} />…
            </Trans>
          ) : (
            <Trans>Asking your router to open the ports…</Trans>
          )}
        </Verdict>
      </ResultCard>
    );
  }
  if (error) {
    return (
      <ResultCard tone="alarm" role="alert">
        <Verdict icon={<CircleX className="size-3.5 shrink-0" />}>
          <Trans>Could not check your router</Trans>
        </Verdict>
        <Details lines={[error]} />
      </ResultCard>
    );
  }
  if (!report) return null;

  const problem = isReachabilityProblem(report);
  // Still a problem, and still explained, but not a fault to draw in red when
  // the relay is about to carry the battle anyway.
  const alarming = problem && !relayWillCarry;
  const address = joinAddress(report);
  const said = readout(report, relayWillCarry);
  // The router's own words, only under an outcome they explain. A host already
  // on the internet has "no UPnP gateway answered" against their name because
  // there is no gateway to answer, and that reads as a fault they have not got.
  const lines = [
    ...said.more,
    ...(problem && report.problem ? [report.problem] : []),
  ];
  const icon = !problem ? (
    <CircleCheck className="size-3.5 shrink-0 text-emerald-500" />
  ) : alarming ? (
    <CircleX className="size-3.5 shrink-0" />
  ) : (
    <Info className="size-3.5 shrink-0" />
  );

  return (
    <ResultCard tone={alarming ? "alarm" : "quiet"}>
      <Verdict icon={icon} strong={!alarming}>
        {said.title}
      </Verdict>
      {said.note && <span className="pl-5">{said.note}</span>}
      {address && (
        <span className="pl-5">
          <CopyableAddress address={address} />
        </span>
      )}
      {said.fix && <span className="pl-5">{said.fix}</span>}
      <Details lines={lines} />
    </ResultCard>
  );
}

/** What one outcome says: the verdict, a line under it, what to do, and what
 *  goes behind Details. Pure. */
function readout(
  report: DirectReachability,
  relayWillCarry: boolean,
): {
  title: ReactNode;
  note?: ReactNode;
  fix?: ReactNode;
  more: string[];
} {
  const lan = report.lanAddress;
  const method = methodLabel(report.method);
  switch (reachabilityState(report)) {
    case "direct":
      return {
        title: <Trans>Players can reach you</Trans>,
        note: (
          <Trans>This machine is on the internet under its own address.</Trans>
        ),
        more: [],
      };
    case "open":
      return {
        title: <Trans>Players can reach you</Trans>,
        note: (
          <Trans>
            {method} opened <Ports ports={report.ports} />.
          </Trans>
        ),
        more: [],
      };
    case "noAddress":
      return {
        title:
          report.ports.length > 1 ? (
            <Trans>
              <Ports ports={report.ports} /> are open
            </Trans>
          ) : (
            <Trans>
              <Ports ports={report.ports} /> is open
            </Trans>
          ),
        note: <Trans>No server would say what your public address is.</Trans>,
        fix: lan ? (
          <Trans>
            Find it another way, or on this network use <Code>{lan}</Code>.
          </Trans>
        ) : (
          <Trans>Find it another way to share it.</Trans>
        ),
        more: [],
      };
    case "doubleNat":
      return {
        title: <Trans>Your internet provider blocks the way in</Trans>,
        note: (
          <Trans>
            Your router opened <Ports ports={report.ports} />, but your
            provider's own NAT sits in front of it.
          </Trans>
        ),
        fix: (
          <Trans>
            No router setting fixes this. Ask your provider for a public
            address.
          </Trans>
        ),
        more: report.routerAddress
          ? [
              t`Your router's own address is ${report.routerAddress}, which the internet does not route to.`,
            ]
          : [],
      };
    case "refused":
      return {
        title:
          report.wanted.length > 1 ? (
            <Trans>
              <Ports ports={report.wanted} /> aren't open
            </Trans>
          ) : (
            <Trans>
              <Ports ports={report.wanted} /> isn't open
            </Trans>
          ),
        // One line: why the fix is worth doing, which depends on what happens
        // without it, then the fix. With the relay carrying the battle it buys
        // a direct connection, and without one it is the only way in.
        fix: (
          <>
            {relayWillCarry ? (
              <Trans>
                Fix this so players outside your network can connect without the
                relay.
              </Trans>
            ) : (
              <Trans>Fix this so players outside your network can join.</Trans>
            )}{" "}
            {lan ? (
              <Trans>
                Enable UPnP or NAT-PMP in your router, or forward{" "}
                <Ports ports={report.wanted} /> to <Code>{lan}</Code>.
              </Trans>
            ) : (
              <Trans>
                Enable UPnP or NAT-PMP in your router, or forward{" "}
                <Ports ports={report.wanted} /> by hand.
              </Trans>
            )}
          </>
        ),
        more: [],
      };
  }
}

/** Ports as a router's settings page names them, each one set as code. */
function Ports({
  ports,
}: {
  ports: { port: number; transport: DirectTransport }[];
}) {
  return ports.map((p, i) => (
    <Fragment key={`${p.transport}-${p.port}`}>
      {i > 0 && (
        <>
          {" "}
          <Trans>and</Trans>{" "}
        </>
      )}
      <Code>{`${p.transport.toUpperCase()} ${p.port}`}</Code>
    </Fragment>
  ));
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-background px-1 py-px font-mono text-foreground">
      {children}
    </code>
  );
}

/** The address to send a friend, and one press to put it on the clipboard. */
function CopyableAddress({ address }: { address: string }) {
  const { t } = useLingui();
  return (
    <span className="flex items-center gap-2">
      <code className="select-all rounded bg-background px-1.5 py-0.5 font-mono text-foreground">
        {address}
      </code>
      <CopyButton
        value={address}
        label={t`Copy ${address}, the address somebody outside your network joins at`}
      >
        <Trans>Copy</Trans>
      </CopyButton>
    </span>
  );
}
