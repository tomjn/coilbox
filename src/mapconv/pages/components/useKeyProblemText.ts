import { useLingui } from "@lingui/react/macro";
import { type KeyProblem, LONGEST_KEY } from "../../overlayEdits";

/** Why a key cannot be used, as text. */
export function useKeyProblemText() {
  const { t } = useLingui();
  return (problem: KeyProblem): string => {
    switch (problem) {
      case "form":
        return t`Use small letters, digits and _, start with a letter, and use at most ${LONGEST_KEY} characters.`;
      case "reserved":
        return t`Windows does not allow this name for a file.`;
      case "used":
        return t`Another overlay has this key.`;
    }
  };
}
