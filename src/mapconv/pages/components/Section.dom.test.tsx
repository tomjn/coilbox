// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { Mountain } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Section } from "./Section";

vi.mock("../../imageCache", () => ({
  getImageInfo: (path: string) =>
    Promise.resolve({ width: 1024, height: 1024, thumb: `thumb:${path}` }),
}));

afterEach(cleanup);

const section = (open: boolean) =>
  render(
    <Section
      title="Source maps"
      icon={Mountain}
      images={["/maps/height.png", undefined, "", "/maps/metal.png"]}
      open={open}
      onOpenChange={() => {}}
    >
      <p>fields</p>
    </Section>,
  );

const thumbs = () =>
  [...document.querySelectorAll("img")].map((i) => i.getAttribute("src"));

describe("Section", () => {
  it("shows a thumbnail of each chosen image while shut", async () => {
    section(false);
    await screen.findAllByTitle(/maps/);
    expect(thumbs()).toEqual([
      "thumb:/maps/height.png",
      "thumb:/maps/metal.png",
    ]);
  });

  it("drops the thumbnails once open", async () => {
    section(true);
    await screen.findByText("fields");
    expect(thumbs()).toEqual([]);
  });

  it("shows a swatch of each set colour while shut, and none once open", () => {
    const water = (open: boolean) =>
      render(
        <Section
          title="Water"
          icon={Mountain}
          colours={["#336699", "", "#3369", "#ff0000"]}
          open={open}
          onOpenChange={() => {}}
        >
          <p>fields</p>
        </Section>,
      );
    water(false);
    expect(
      screen.getAllByTitle(/^#/).map((s) => s.getAttribute("title")),
    ).toEqual(["#336699", "#ff0000"]);
    cleanup();
    water(true);
    expect(screen.queryAllByTitle(/^#/)).toEqual([]);
  });
});
