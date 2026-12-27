// @vitest-environment happy-dom
/**
 * Issue #4604: the conquest setup's text comes out of the Lingui catalog. The
 * catalog here is a fixture, not a real translation. It renames a few strings
 * so a translated one can be told from the English source.
 */
import { i18n } from "@lingui/core";
import { msg, select } from "@lingui/core/macro";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { locationCount } from "../../mapStyle";
import type { MapSkin } from "../../model";
import { ThreatLevelSelect } from "./ThreatLevelSelect";

const n = 0;
const skin = undefined as MapSkin | undefined;
const count = 0;

function fixtureCatalog() {
  return {
    [msg`Threat level`.id]: "Fixture threat level",
    [msg`Level ${n}`.id]: "Fixture level {n}",
    // The id of a select message, built the way `locationCount` builds it.
    [msg`${select(skin ?? "galaxy", {
      galaxy: `${count} systems`,
      theatre: `${count} locations`,
      cities: `${count} cities`,
      territories: `${count} provinces`,
      other: `${count} locations`,
    })}`.id]:
      "{0, select, territories {Fixture {count} provinces} other {Fixture {count} cities}}",
  };
}

function renderSelect() {
  render(
    <I18nProvider i18n={i18n}>
      <ThreatLevelSelect value={0} ceiling={0} onChange={() => {}} />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  i18n.loadAndActivate({ locale: "en", messages: {} });
});

describe("the conquest setup's text", () => {
  it("shows the fixture catalog's threat level control", () => {
    i18n.loadAndActivate({ locale: "fr", messages: fixtureCatalog() });
    renderSelect();
    expect(screen.getByText("Fixture threat level")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Fixture level 0/ })).toBeTruthy();
    expect(screen.queryByText("Threat level")).toBeNull();
  });

  it("stays in English when the catalog has no translation", () => {
    renderSelect();
    expect(screen.getByText("Threat level")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Level 0/ })).toBeTruthy();
  });

  it("follows a language change while mounted", async () => {
    renderSelect();
    expect(screen.getByText("Threat level")).toBeTruthy();
    await act(async () => {
      i18n.loadAndActivate({ locale: "fr", messages: fixtureCatalog() });
    });
    expect(screen.getByText("Fixture threat level")).toBeTruthy();
  });

  it("words a size by the map style's own noun", () => {
    i18n.loadAndActivate({ locale: "fr", messages: fixtureCatalog() });
    expect(locationCount("territories", 12)).toBe("Fixture 12 provinces");
    expect(locationCount("cities", 12)).toBe("Fixture 12 cities");
  });
});
