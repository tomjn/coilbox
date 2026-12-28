// @vitest-environment happy-dom

/**
 * The member list's drag handle, driven by the keyboard and by the pointer.
 *
 * happy-dom lays nothing out, so every element's `clientWidth` is 0 and the
 * handle would have nothing to clamp against. The container is given a width
 * here, which is the one thing about the real page this needs.
 *
 * happy-dom has no pointer capture either, so that is stubbed.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "../bindings";
import { MemberList } from "./MemberList";
import { DEFAULT_WIDTH, KEY_STEP, maxWidth } from "./memberListWidth";

const store = vi.hoisted(() => ({ values: new Map<string, unknown>() }));

vi.mock("@picoframe/frame", async (importOriginal) => {
  const react = await import("react");
  return {
    ...(await importOriginal<typeof import("@picoframe/frame")>()),
    useSetting: <T,>(key: string, initial: T) => {
      const [value, setValue] = react.useState<T>(
        store.values.has(key) ? (store.values.get(key) as T) : initial,
      );
      return [
        value,
        (next: T) => {
          store.values.set(key, next);
          setValue(next);
        },
      ] as const;
    },
  };
});

const PAGE = 1600;
const KEY = "multiplayer.memberListWidth";

function user(name: string): User {
  return {
    name,
    country: "",
    userId: "1",
    agent: "",
    status: { ingame: false, away: false, rank: 0, access: false, bot: false },
    rating: {},
  } as User;
}

function mount(width = PAGE) {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: width });
  document.body.append(container);
  return render(<MemberList members={[user("a-very-long-username")]} />, {
    container,
  });
}

function handle() {
  return screen.getByRole("separator", { name: "Resize the member list" });
}

function drawnWidth() {
  return Number.parseInt(screen.getByRole("complementary").style.width, 10);
}

beforeEach(() => store.values.clear());
afterEach(cleanup);

it("is a vertical separator that reads its width out", () => {
  mount();
  expect(handle().getAttribute("aria-orientation")).toBe("vertical");
  expect(handle().getAttribute("aria-valuenow")).toBe(String(DEFAULT_WIDTH));
  expect(handle().getAttribute("aria-valuemax")).toBe(String(maxWidth(PAGE)));
  expect(handle().tabIndex).toBe(0);
});

it("widens on the left arrow and narrows on the right", () => {
  mount();
  fireEvent.keyDown(handle(), { key: "ArrowLeft" });
  fireEvent.keyDown(handle(), { key: "ArrowLeft" });
  expect(drawnWidth()).toBe(DEFAULT_WIDTH + 2 * KEY_STEP);
  fireEvent.keyDown(handle(), { key: "ArrowRight" });
  expect(drawnWidth()).toBe(DEFAULT_WIDTH + KEY_STEP);
  expect(store.values.get(KEY)).toBe(DEFAULT_WIDTH + KEY_STEP);
});

it("reads the stored width on mount", () => {
  store.values.set(KEY, 400);
  mount();
  expect(drawnWidth()).toBe(400);
  expect(handle().getAttribute("aria-valuenow")).toBe("400");
});

it("draws a stored width inside a smaller page without rewriting it", () => {
  store.values.set(KEY, 1200);
  mount(PAGE / 2);
  expect(drawnWidth()).toBe(maxWidth(PAGE / 2));
  expect(store.values.get(KEY)).toBe(1200);
});

it("goes back to the default on a double-click", () => {
  store.values.set(KEY, 400);
  mount();
  fireEvent.doubleClick(handle());
  expect(drawnWidth()).toBe(DEFAULT_WIDTH);
  expect(store.values.get(KEY)).toBe(DEFAULT_WIDTH);
});

describe("dragging the handle (issue #6832)", () => {
  const SMALL = PAGE / 2;
  const down = (x: number) => {
    handle().setPointerCapture = vi.fn();
    handle().releasePointerCapture = vi.fn();
    fireEvent.pointerDown(handle(), { clientX: x, pointerId: 1 });
  };

  it.each(["pointerUp", "pointerCancel"] as const)(
    "keeps the saved width when a press ends in %s without a drag",
    (end) => {
      store.values.set(KEY, 1200);
      mount(SMALL);
      down(500);
      fireEvent[end](handle(), { clientX: 500, pointerId: 1 });
      expect(store.values.get(KEY)).toBe(1200);
    },
  );

  it("keeps the saved width when the pointer comes back to where it was", () => {
    store.values.set(KEY, 1200);
    mount(SMALL);
    down(500);
    fireEvent.pointerMove(handle(), { clientX: 560, pointerId: 1 });
    expect(drawnWidth()).toBe(maxWidth(SMALL) - 60);
    fireEvent.pointerMove(handle(), { clientX: 500, pointerId: 1 });
    fireEvent.pointerUp(handle(), { clientX: 500, pointerId: 1 });
    expect(store.values.get(KEY)).toBe(1200);
    // The drag is over, so the pointer no longer moves the list.
    fireEvent.pointerMove(handle(), { clientX: 700, pointerId: 1 });
    expect(drawnWidth()).toBe(maxWidth(SMALL));
  });

  it("stores the width a drag ends on", () => {
    store.values.set(KEY, 1200);
    mount(SMALL);
    down(500);
    fireEvent.pointerMove(handle(), { clientX: 560, pointerId: 1 });
    expect(store.values.get(KEY)).toBe(1200);
    fireEvent.pointerUp(handle(), { clientX: 560, pointerId: 1 });
    expect(store.values.get(KEY)).toBe(maxWidth(SMALL) - 60);
  });
});

it("shows a long username in full on hover", () => {
  mount();
  expect(screen.getByTitle("a-very-long-username").textContent).toBe(
    "a-very-long-username",
  );
});

it("puts presence first, then the name, then rank and flag (issue #3695)", () => {
  const container = document.createElement("div");
  document.body.append(container);
  const amy = { ...user("amy"), country: "GB" };
  amy.status = { ...amy.status, rank: 3 };
  render(
    <MemberList
      members={[amy]}
      presenceFor={() => "inBattle"}
      renderActions={(u) => <button type="button">Actions for {u.name}</button>}
    />,
    { container },
  );
  const row = screen.getByRole("listitem");
  const order = [
    screen.getByText("In battle"),
    screen.getByTitle("amy"),
    screen.getByRole("img", { name: "Rank 3 of 7" }),
    screen.getByRole("img", { name: "Country: GB" }),
    screen.getByRole("button", { name: "Actions for amy" }),
  ];
  for (const el of order) expect(row.contains(el)).toBe(true);
  for (let i = 1; i < order.length; i++) {
    expect(
      order[i - 1].compareDocumentPosition(order[i]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  }
  // The label is for screen readers and the tooltip, not printed on the row.
  expect(screen.getByText("In battle").className).toContain("sr-only");
});

it("has a close button in the header when it can be closed", () => {
  const onClose = vi.fn();
  render(<MemberList members={[user("alice")]} onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "Close members" }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("marks you, a friend and a party member in words as well as colour", () => {
  const marks = { me: "you", pal: "friend", mate: "party" } as const;
  render(
    <MemberList
      members={[user("me"), user("pal"), user("mate"), user("stranger")]}
      markFor={(name) => marks[name as keyof typeof marks] ?? null}
    />,
  );
  const row = (name: string) => {
    const li = screen.getByText(name).closest("li");
    if (!li) throw new Error(`no row for ${name}`);
    return li;
  };

  expect(row("me").querySelector('[aria-label="You"]')).toBeTruthy();
  expect(row("pal").querySelector('[aria-label="Friend"]')).toBeTruthy();
  expect(
    row("mate").querySelector('[aria-label="In your party"]'),
  ).toBeTruthy();
  // A stranger gets no glyph and keeps the ordinary text colour.
  expect(
    row("stranger").querySelector(
      '[aria-label="You"], [aria-label="Friend"], [aria-label="In your party"]',
    ),
  ).toBeNull();
  expect(screen.getByText("stranger").className).toBe("truncate");
  expect(screen.getByText("pal").className).toContain("dark:text-");
});
