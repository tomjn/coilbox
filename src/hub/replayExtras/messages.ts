import { t } from "@lingui/core/macro";
import type {
  AnalysisAnswer,
  ArchiveUploadOutcome,
  StatsAnswer,
} from "../archiveUploads";
import {
  describeUploadEnd,
  type UploadEnding,
  type UploadName,
} from "../upload/messages";

/** The words for how sending a match's analysis or track went (issue #5495). */

/** Why the hub's check refused an analysis, in words. */
export function describeAnalysisRefusal(reason: string | null): string {
  switch (reason) {
    case "not_listed":
      return t`The hub stopped listing the replay before it checked the analysis.`;
    case "check_failed":
      return t`The hub could not finish checking the analysis.`;
    // A replay the hub listed before it could check server recorded replays.
    case "no_totals":
      return t`The hub cannot check an analysis of this replay yet.`;
    default:
      return t`The hub's check found the analysis does not match the replay.`;
  }
}

/** Why an analysis was not sent, in words. */
export function describeAnalysisStop(
  answer: Extract<AnalysisAnswer, { kind: "stopped" }>,
): string {
  switch (answer.code) {
    case "not_listed":
      return t`The hub does not list this replay yet. Send the replay first.`;
    case "unauthorised":
      return t`The hub did not accept your sign-in. Sign in again and try once more.`;
    case "unreachable":
      return t`Coilbox could not reach the hub. Try again later.`;
    default:
      return answer.said;
  }
}

/** Whether an analysis send that stopped this way is worth another try. */
export function analysisWorthAnotherTry(
  answer: Extract<AnalysisAnswer, { kind: "stopped" }>,
): boolean {
  const { source, code, status } = answer;
  if (source === "local") return true;
  if (status !== null && (status >= 500 || status === 408 || status === 429)) {
    return true;
  }
  return ["not_listed", "unauthorised", "unreachable", "bad_answer"].includes(
    code,
  );
}

/** Why the hub's check refused a stats file (issue #5647), in words. */
export function describeStatsRefusal(reason: string | null): string {
  switch (reason) {
    case "not_listed":
    case "no_analysis":
    case "no_track":
      return t`The hub stopped listing the replay, its analysis or its track before it checked the match stats.`;
    case "check_failed":
      return t`The hub could not finish checking the match stats.`;
    case "unreadable":
      return t`The hub could not read the match stats.`;
    default:
      return t`The hub's check found the match stats do not match the analysis.`;
  }
}

/** Why a stats file was not sent, in words. */
export function describeStatsStop(
  answer: Extract<StatsAnswer, { kind: "stopped" }>,
): string {
  switch (answer.code) {
    // A bare 404 is a hub from before the stats route. The hub's own 404
    // comes with `not_listed`.
    case "not_found":
      return t`This hub cannot take match stats yet.`;
    case "not_listed":
      return t`The hub does not list this replay.`;
    case "no_analysis":
      return t`The hub has not kept an analysis of this match yet. Try again once its check has finished.`;
    case "no_track":
      return t`The hub does not list a track of this match yet. Try again once the track is on the hub.`;
    case "unauthorised":
      return t`The hub did not accept your sign-in. Sign in again and try once more.`;
    case "unreachable":
      return t`Coilbox could not reach the hub. Try again later.`;
    default:
      return answer.said;
  }
}

/** Whether a stats send that stopped this way could go through if sent
 *  again. Not for a hub without the route, or a replay it does not list. */
export function statsWorthAnotherTry(
  answer: Extract<StatsAnswer, { kind: "stopped" }>,
): boolean {
  return answer.code !== "not_found" && answer.code !== "not_listed";
}

const NO_LINKS = { listed: null, game: null };

/** The title when a match's track did not go. */
export function trackNotSent(mapName: string): string {
  return t`The track of the match on ${mapName} was not sent`;
}

/** What to tell a player when a track upload ends. */
export function describeTrackEnd(
  outcome: ArchiveUploadOutcome,
  upload: UploadName,
  heldAlready: boolean,
): UploadEnding {
  const { name } = upload;
  if (outcome.kind === "listed" && heldAlready) {
    return {
      level: "info",
      title:
        upload.kind === "track"
          ? t`The hub already has a track of the match on ${name}`
          : t`The hub already has a track of this match`,
      body: t`Nothing was uploaded.`,
      retry: false,
    };
  }
  if (outcome.kind === "listed") {
    const { title } = describeUploadEnd(outcome, upload, NO_LINKS);
    return { level: "success", title, retry: false };
  }
  const notSent =
    upload.kind === "track" ? trackNotSent(name) : t`The track was not sent`;
  if (outcome.kind === "stopped") {
    switch (outcome.code) {
      case "no_analysis":
        return {
          level: "warning",
          title: notSent,
          body: t`The hub has not passed an analysis of this match yet. Try again once its check has finished.`,
          retry: true,
        };
      case "uploading":
        return {
          level: "warning",
          title: notSent,
          body: t`Someone else is sending a track of this match right now. Try again later.`,
          retry: true,
        };
      case "older_kept":
        return {
          level: "warning",
          title: notSent,
          body: t`The hub is keeping its older track of this match, because it cannot replace it right now. Try again later.`,
          retry: true,
        };
      case "unknown_format":
        return {
          level: "error",
          title: notSent,
          body: t`The hub does not take tracks in this format.`,
          retry: false,
        };
      case "not_listed":
      case "not_found":
        return {
          level: "error",
          title: notSent,
          body: t`The hub does not list this replay.`,
          retry: false,
        };
      case "no_track_mirror":
        return {
          level: "warning",
          title: notSent,
          body: t`No mirror can take an upload right now. Try again later.`,
          retry: true,
        };
    }
  }
  return describeUploadEnd(outcome, upload, NO_LINKS);
}

/** Whether a track send that ended this way is worth another try later. */
export function trackWorthAnotherTry(
  outcome: Extract<ArchiveUploadOutcome, { kind: "stopped" }>,
): boolean {
  const { source, code, status } = outcome;
  if (source === "mirror") return code !== "removed" && code !== "too_large";
  if (source === "local") return true;
  if (status !== null && (status >= 500 || status === 408 || status === 429)) {
    return true;
  }
  return [
    "no_analysis",
    "uploading",
    "unauthorised",
    "unreachable",
    "no_track_mirror",
    "not_configured",
    "bad_answer",
  ].includes(code);
}
