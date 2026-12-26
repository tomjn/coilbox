// @vitest-environment happy-dom
/**
 * A setting that cannot be saved must say so and give the control back
 * (issue #6727). The command throws rather than answering `ok: false` when the
 * worker times out or the content folder is read only.
 */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type {
  EngineConfigSetting,
  EngineConfigWriteResult,
} from "../../bindings";
import { EngineSettingField } from "./EngineSettingField";

const READ_ONLY = "is in a content folder set to read only in coilbox.";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A write whose answer the test gives when it chooses. */
function heldWrite() {
  const { promise, resolve, reject } = deferred<EngineConfigWriteResult>();
  return { onWrite: vi.fn(() => promise), resolve, reject };
}

function renderField(
  setting: Partial<EngineConfigSetting>,
  onWrite: () => Promise<EngineConfigWriteResult>,
) {
  return render(
    <I18nProvider i18n={i18n}>
      <TooltipProvider>
        <EngineSettingField
          setting={{
            key: "Shadows",
            label: "Shadows",
            category: "graphics",
            type: "bool",
            value: "0",
            default: "0",
            ...setting,
          }}
          writable
          onWrite={onWrite}
        />
      </TooltipProvider>
    </I18nProvider>,
  );
}

beforeEach(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
afterEach(cleanup);

it("shows why a switch could not be saved and gives it back", async () => {
  const { onWrite, reject } = heldWrite();
  const { container } = renderField({}, onWrite);
  const control = screen.getByRole<HTMLButtonElement>("switch");

  fireEvent.click(control);
  expect(onWrite).toHaveBeenCalledWith("Shadows", "1");
  expect(control.disabled).toBe(true);
  expect(container.querySelector(".animate-spin")).not.toBeNull();

  await act(async () => reject(new Error(READ_ONLY)));

  expect(screen.getByText(READ_ONLY)).toBeTruthy();
  expect(control.disabled).toBe(false);
  expect(control.getAttribute("aria-checked")).toBe("false");
  expect(container.querySelector(".animate-spin")).toBeNull();
});

it("puts the saved value back in a number field that could not be saved", async () => {
  const { onWrite, reject } = heldWrite();
  renderField({ type: "number", value: "60", default: "60" }, onWrite);
  const input = screen.getByRole<HTMLInputElement>("spinbutton");

  fireEvent.change(input, { target: { value: "90" } });
  fireEvent.blur(input);
  expect(onWrite).toHaveBeenCalledWith("Shadows", "90");

  await act(async () => reject(new Error(READ_ONLY)));

  expect(screen.getByText(READ_ONLY)).toBeTruthy();
  expect(input.value).toBe("60");
  expect(input.disabled).toBe(false);
});
