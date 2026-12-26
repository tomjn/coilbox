/**
 * The breadcrumb of a blueprint that is not in the library, or not read yet:
 * the word it falls back to is translated.
 */
import { msg } from "@lingui/core/macro";
import { afterEach, expect, it } from "vitest";
import { i18n } from "@/i18n";
import contentPlugin from "./index";

afterEach(() => i18n.loadAndActivate({ locale: "en", messages: {} }));

it("names an unread blueprint in the app language", () => {
  i18n.loadAndActivate({
    locale: "de",
    messages: { [msg`Blueprint`.id]: "Bauplan" },
  });
  const route = contentPlugin.routes?.find(
    (r) => r.path === "library/blueprints/:id",
  );
  const crumb = route?.crumb as (c: {
    params: Record<string, string>;
  }) => string;
  expect(crumb({ params: { id: "gone" } })).toBe("Bauplan");
});
