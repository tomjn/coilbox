// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { MapinfoRead, TaImported } from "./bindings";
import { defaultMapinfoDraft, type MapinfoDraft } from "./mapinfoForm";
import { useNoFog } from "./noFog";
import { SkyOptions } from "./pages/components/MapinfoOptions";
import { taMapinfo } from "./taProject";

let draft: MapinfoDraft;

function Page(props: {
  start?: Partial<MapinfoDraft>;
  file?: MapinfoRead;
  folder?: string;
}) {
  const { start, file = null, folder = "/m" } = props;
  const [value, setValue] = useState({ ...defaultMapinfoDraft, ...start });
  draft = value;
  const noFog = useNoFog(value, file, folder, setValue);
  return (
    <SkyOptions
      value={value}
      onChange={setValue}
      file={file}
      onNoFog={noFog.set}
    />
  );
}

const box = () => screen.getByRole("checkbox", { name: "No fog" });
const isOn = () => box().getAttribute("aria-checked") === "true";
const fog = () => [draft.fogStart, draft.fogEnd];
const fields = () =>
  ["Fog start", "Fog end"].filter((name) => screen.queryByLabelText(name));

afterEach(cleanup);

describe("No fog", () => {
  it("puts back what was typed", () => {
    render(<Page start={{ fogStart: "0.3", fogEnd: "0.8" }} />);
    expect(isOn()).toBe(false);
    fireEvent.click(box());
    expect(isOn()).toBe(true);
    expect(fog()).toEqual(["10", "11"]);
    expect(fields()).toEqual([]);
    screen.getByLabelText("Fog colour");
    fireEvent.click(box());
    expect(isOn()).toBe(false);
    expect(fog()).toEqual(["0.3", "0.8"]);
    expect(fields()).toHaveLength(2);
  });

  it("puts back what only the file says, which the next write takes away", () => {
    render(<Page file={{ fogStart: 0.2 } as MapinfoRead} />);
    fireEvent.click(box());
    fireEvent.click(box());
    expect(fog()).toEqual(["0.2", "1"]);
  });

  it("is on for a file with none, and then gives the engine's own fog", () => {
    render(<Page file={{ fogStart: 10, fogEnd: 11 } as MapinfoRead} />);
    expect(isOn()).toBe(true);
    fireEvent.click(box());
    expect(isOn()).toBe(false);
    expect(fog()).toEqual(["0.1", "1"]);
  });

  it("puts back the file's fog once the page has been closed", () => {
    render(
      <Page
        start={{ fogStart: "10", fogEnd: "11" }}
        file={{ fogStart: 0.3, fogEnd: 0.8 } as MapinfoRead}
      />,
    );
    fireEvent.click(box());
    expect(fog()).toEqual(["0.3", "0.8"]);
  });

  it("puts back a file's fog that starts as far as the engine draws", () => {
    render(
      <Page
        start={{ fogStart: "10", fogEnd: "11" }}
        file={{ fogStart: 1, fogEnd: 1 } as MapinfoRead}
      />,
    );
    fireEvent.click(box());
    expect(fog()).toEqual(["1", "1"]);
    expect(isOn()).toBe(false);
  });

  it("does not turn on while a number is typed", () => {
    render(<Page start={{ fogStart: "0.3", fogEnd: "0.8" }} />);
    for (const value of ["1", "10"]) {
      fireEvent.change(screen.getByLabelText("Fog start"), {
        target: { value },
      });
      expect(isOn()).toBe(false);
      expect(fields()).toHaveLength(2);
    }
    expect(fog()).toEqual(["10", "0.8"]);
  });

  it("starts on for an import", () => {
    const made = { kingdoms: false, planet: "ice", water: null, starts: [] };
    const start = taMapinfo({
      ...made,
      spots: [],
      metalmap: null,
    } as unknown as TaImported);
    render(<Page start={{ ...start, minWind: "", maxWind: "" }} />);
    expect(isOn()).toBe(true);
  });

  it("does not give a map the fog of another", async () => {
    const start = { fogStart: "0.3", fogEnd: "0.8" };
    const { rerender } = render(<Page start={start} />);
    fireEvent.click(box());
    rerender(<Page start={start} folder="/other" />);
    fireEvent.click(box());
    await waitFor(() => expect(fog()).toEqual(["0.1", "1"]));
  });
});
