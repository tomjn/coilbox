import { select, t } from "@lingui/core/macro";
import type { ArchiveUploadOutcome } from "../archiveUploads";

/** What to tell a player when an archive upload ends. */
export interface UploadEnding {
  level: "success" | "info" | "warning" | "error";
  title: string;
  body?: string;
  /** A hub page that goes with the message, with the words for its button. */
  link?: { url: string; label: string };
  /** Whether pressing upload again is a sensible next step. */
  retry: boolean;
  /** Whether the game or map has to be sent to the hub, as the send control
   *  does, before the file can be uploaded. */
  sendFirst?: boolean;
}

/**
 * What an upload is called. Each title is worded for each kind, because in many
 * languages the verb has to agree with what was sent.
 */
export interface UploadName {
  /** `file` is an upload nobody named, known by its file name. */
  kind: "map" | "game" | "replay" | "track" | "file";
  /** The map's or the game's name. For a replay or a track, the name of the map
   *  the match was on. For a file, its file name. */
  name: string;
}

/** What an upload is called, on its own: "The replay on Tabula". */
export function uploadTitle({ kind, name }: UploadName): string {
  return select(kind, {
    map: `${name}`,
    game: `${name}`,
    replay: `The replay on ${name}`,
    track: `The track of the match on ${name}`,
    other: `${name}`,
  });
}

/** Where the message can point a player, by what it is about. */
export interface UploadLinks {
  /** The archive's page on the hub, when it has one. */
  listed: string | null;
  /** The game's page on the hub, where its owner can be asked about. */
  game: string | null;
}

/**
 * The words for one way an upload can end.
 *
 * Worded from `outcome.code` and who refused. `said` is Rust's English and is
 * only the fallback for a code a newer hub or mirror sent. The hub's `duplicate`
 * and the mirror's `exists` are different messages: one means the hub already
 * lists the archive, the other means a mirror has a file the hub does not.
 */
export function describeUploadEnd(
  outcome: ArchiveUploadOutcome,
  upload: UploadName,
  links: UploadLinks,
  heldAlready = false,
): UploadEnding {
  const { kind, name } = upload;
  const hubHasIt = select(kind, {
    map: `The hub already has ${name}`,
    game: `The hub already has ${name}`,
    replay: `The hub already has the replay on ${name}`,
    track: `The hub already has the track of the match on ${name}`,
    other: `The hub already has ${name}`,
  });
  if (outcome.kind === "listed" && heldAlready) {
    return {
      level: "info",
      title: hubHasIt,
      body: t`Nothing was uploaded. The hub has you down as having sent it too.`,
      link: links.listed
        ? { url: links.listed, label: t`Show on hub` }
        : undefined,
      retry: false,
    };
  }
  if (outcome.kind === "listed") {
    return {
      level: "success",
      title: select(kind, {
        map: `${name} is on the hub`,
        game: `${name} is on the hub`,
        replay: `The replay on ${name} is on the hub`,
        track: `The track of the match on ${name} is on the hub`,
        other: `${name} is on the hub`,
      }),
      body: t`Other players can now download it from the hub's mirrors.`,
      link: links.listed
        ? { url: links.listed, label: t`Show on hub` }
        : undefined,
      retry: false,
    };
  }
  if (outcome.kind === "cancelled") {
    return {
      level: "info",
      title: select(kind, {
        map: `Stopped uploading ${name}`,
        game: `Stopped uploading ${name}`,
        replay: `Stopped uploading the replay on ${name}`,
        track: `Stopped uploading the track of the match on ${name}`,
        other: `Stopped uploading ${name}`,
      }),
      body: t`The mirror keeps what it received, so uploading it again carries on from there.`,
      retry: true,
    };
  }

  const notUploaded = notUploadedTitle(upload);
  if (outcome.source === "hub" && outcome.code.startsWith("refused_")) {
    const reason = outcome.code.slice("refused_".length);
    return {
      level: "error",
      title: select(kind, {
        map: `${name} was refused`,
        game: `${name} was refused`,
        replay: `The replay on ${name} was refused`,
        track: `The track of the match on ${name} was refused`,
        other: `${name} was refused`,
      }),
      body: describeReplayRefusal(reason) ?? outcome.said,
      // Every other reason is about the file or what was read from it, so the
      // same send would be refused again.
      retry: reason === "wrong_file" || reason === "check_failed",
    };
  }
  switch (outcome.code) {
    case "duplicate": {
      const existing = outcome.duplicate;
      const link = existing?.url
        ? { url: existing.url, label: t`Show on hub` }
        : undefined;
      const body =
        existing?.check === "sha256"
          ? t`The hub already has a file with exactly the same contents.`
          : existing?.check === "filename"
            ? t`The hub already has a file with the same name.`
            : existing?.check === "name_version"
              ? t`The hub already has an archive with the same name and version.`
              : t`The hub already has this archive.`;
      return {
        level: "info",
        title: hubHasIt,
        body,
        link,
        retry: false,
      };
    }
    case "not_owner":
      return {
        level: "error",
        title: notUploaded,
        body: t`Only the game's owner can upload it. You can ask to own it on the game's page on the hub.`,
        link: links.game
          ? { url: links.game, label: t`Open the game on the hub` }
          : undefined,
        retry: false,
      };
    case "unknown_game":
      return {
        level: "error",
        title: notUploaded,
        body: t`The hub does not know this game yet. Send it to the hub first, then upload the file.`,
        retry: false,
        sendFirst: true,
      };
    case "unknown_map":
      return {
        level: "error",
        title: notUploaded,
        body: t`The hub does not know this map yet. Send it to the hub first, then upload the file.`,
        retry: false,
        sendFirst: true,
      };
    case "not_in_replay":
      return {
        level: "error",
        title: notUploaded,
        body: t`The hub found nobody in the replay under the name it was sent with.`,
        retry: false,
      };
    case "uploading":
      return {
        level: "warning",
        title: notUploaded,
        body: t`Someone else who was in the match is sending it right now. Try again later, and the hub links you to theirs once it is on the hub.`,
        retry: true,
      };
    case "replay_removed":
      return {
        level: "error",
        title: select(kind, {
          map: `${name} was removed from the hub`,
          game: `${name} was removed from the hub`,
          replay: `The replay on ${name} was removed from the hub`,
          track: `The track of the match on ${name} was removed from the hub`,
          other: `${name} was removed from the hub`,
        }),
        body: t`A moderator took this match down from the hub, so it cannot be sent again.`,
        retry: false,
      };
    case "lapsed":
      return {
        level: "warning",
        title: notUploaded,
        body: t`The upload did not finish in time. Send it again.`,
        retry: true,
      };
    case "not_sent":
      return {
        level: "warning",
        title: notUploaded,
        body: t`The hub no longer has your upload. It may have run out of time, and somebody else may be sending this match. Try again later.`,
        retry: true,
      };
    case "not_kept":
      return {
        level: "error",
        title: notUploaded,
        body: t`The hub did not keep it. Its check may have found the replay did not match what Coilbox read from it, and the hub does not say why.`,
        retry: false,
      };
    case "no_mirror":
    case "no_replay_mirror":
    case "unavailable":
    case "not_configured":
    case "uploads_disabled":
      return {
        level: "warning",
        title: notUploaded,
        body: t`No mirror can take an upload right now. Try again later.`,
        retry: true,
      };
    case "file_changed":
      return {
        level: "warning",
        title: notUploaded,
        body: t`The file changed while it was uploading. Upload it again to send the new version.`,
        retry: true,
      };
    case "exists":
      return {
        level: "error",
        title: notUploaded,
        body: t`A mirror already has a file with this name that the hub has not listed, so the hub cannot list this one.`,
        retry: false,
      };
    case "unauthorised":
      return {
        level: "error",
        title: notUploaded,
        body: t`The hub did not accept your sign-in. Sign in again, then upload it again.`,
        retry: true,
      };
    case "unreachable":
      return {
        level: "warning",
        title: notUploaded,
        body: t`Coilbox could not keep a connection to the hub or its mirror. Check your connection and upload it again to carry on.`,
        retry: true,
      };
    case "too_large":
      return {
        level: "error",
        title: notUploaded,
        body: t`The file is larger than the mirror takes.`,
        retry: false,
      };
    case "unreadable":
      return {
        level: "error",
        title: notUploaded,
        body: t`Coilbox could not read the file.`,
        retry: true,
      };
    case "hash_mismatch":
    case "expired":
    case "write_failed":
    case "internal_error":
      return {
        level: "warning",
        title: notUploaded,
        body: outcome.said,
        retry: true,
      };
    default:
      return {
        level: "error",
        title: notUploaded,
        body: outcome.said,
        retry: false,
      };
  }
}

/** The title for an upload that did not go. */
export function notUploadedTitle({ kind, name }: UploadName): string {
  return select(kind, {
    map: `${name} was not uploaded`,
    game: `${name} was not uploaded`,
    replay: `The replay on ${name} was not uploaded`,
    track: `The track of the match on ${name} was not uploaded`,
    other: `${name} was not uploaded`,
  });
}

/** The words for why the hub's check refused a replay, or nothing for a reason a
 *  newer hub added. The codes are in coilbox-hub's `replay-uploads.md`. */
function describeReplayRefusal(reason: string): string | undefined {
  switch (reason) {
    case "wrong_file":
      return t`The file that reached the hub was not the one Coilbox described. You can send it again.`;
    case "unreadable":
      return t`The hub could not read the replay file. It may be damaged or too large.`;
    case "wrong_game_id":
      return t`The replay file belongs to a different match.`;
    case "no_game_over":
      return t`The replay stops before the match ended. The hub only takes finished matches.`;
    case "no_end_of_game":
      return t`The replay has no end of match results. The hub only takes finished matches.`;
    case "summary_mismatch":
      return t`What Coilbox sent about the match does not agree with the replay file.`;
    case "sender_not_in_replay":
      return t`The name this match was sent under did not play or watch it.`;
    case "check_failed":
      return t`The hub could not finish checking the replay. You can send it again.`;
  }
}
