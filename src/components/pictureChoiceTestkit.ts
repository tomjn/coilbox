import { fireEvent } from "@testing-library/react";

/**
 * Helpers for tests of a page that offers a choice by picture
 * ({@link PictureChoice}) where it once offered a dropdown. A control is the
 * radio group, or the select that is still a select, and these read and drive
 * either, so a test says what it chooses and not how it is drawn.
 */

export type Control = HTMLElement;

const radios = (control: Control) => [
  ...control.querySelectorAll<HTMLElement>("[role=radio]"),
];

/**
 * The words a radio is drawn with, which are its name and its description. A
 * picture is hidden from a screen reader, so its text is not counted.
 */
const labelOf = (radio: HTMLElement) => {
  const label = document
    .querySelector<HTMLElement>(`label[for="${radio.id}"]`)
    ?.cloneNode(true) as HTMLElement | undefined;
  for (const hidden of label?.querySelectorAll("[aria-hidden]") ?? []) {
    hidden.remove();
  }
  return label;
};

/** The group of pictures, or the select, that offers `value`. */
export function controlOffering(value: string): Control {
  const group = [
    ...document.querySelectorAll<HTMLElement>("[role=radiogroup]"),
  ].find((g) => radios(g).some((r) => r.getAttribute("value") === value));
  if (group) return group;
  const select = [...document.querySelectorAll("select")].find((s) =>
    [...s.options].some((o) => o.value === value),
  );
  if (select) return select;
  throw new Error(`nothing offers ${value}`);
}

/** The values a control offers, in order. */
export function valuesOf(control: Control): string[] {
  return control instanceof HTMLSelectElement
    ? [...control.options].map((o) => o.value)
    : radios(control).map((r) => r.getAttribute("value") ?? "");
}

/** The words each choice is drawn with, in order. */
export function labelsOf(control: Control): string[] {
  return control instanceof HTMLSelectElement
    ? [...control.options].map((o) => o.textContent ?? "")
    : radios(control).map((r) => labelOf(r)?.textContent?.trim() ?? "");
}

/** The value that is chosen. */
export function chosenValueOf(control: Control): string {
  if (control instanceof HTMLSelectElement) return control.value;
  return (
    radios(control)
      .find((r) => r.getAttribute("aria-checked") === "true")
      ?.getAttribute("value") ?? ""
  );
}

/** The words the chosen value is drawn with. */
export function chosenLabelOf(control: Control): string {
  if (control instanceof HTMLSelectElement) {
    return control.selectedOptions[0]?.textContent ?? "";
  }
  const chosen = radios(control).find(
    (r) => r.getAttribute("aria-checked") === "true",
  );
  return (chosen && labelOf(chosen)?.textContent?.trim()) || "";
}

/** Choose `value`, as the player does: press the picture, or pick from the list. */
export function choose(control: Control, value: string) {
  if (control instanceof HTMLSelectElement) {
    fireEvent.change(control, { target: { value } });
    return;
  }
  const radio = radios(control).find((r) => r.getAttribute("value") === value);
  if (!radio) throw new Error(`nothing to choose for ${value}`);
  fireEvent.click(radio);
}

/** The form's field headings, top to bottom, whatever draws the choices. */
export const headingsOf = () =>
  [...document.querySelectorAll("span.font-medium")]
    .filter((e) => !e.closest("[role=radiogroup]"))
    .map((e) => e.textContent?.trim());
