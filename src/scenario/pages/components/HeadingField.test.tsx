// @vitest-environment happy-dom
/**
 * The heading field (issue #5844): degrees on screen, radians in the document,
 * written when the field is left.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { HeadingField } from "./HeadingField";

afterEach(cleanup);

function Harness({ start, written }: { start: number; written: number[] }) {
  const [heading, setHeading] = useState(start);
  return (
    <HeadingField
      heading={heading}
      onChange={(next) => {
        written.push(next);
        setHeading(next);
      }}
    />
  );
}

const field = () =>
  screen.getByRole("spinbutton", {
    name: "Heading in degrees",
  }) as HTMLInputElement;

function type(text: string) {
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.blur(field());
}

describe("the heading field", () => {
  it("shows the heading in degrees", () => {
    render(<Harness start={Math.PI / 2} written={[]} />);
    expect(field().value).toBe("90");
  });

  it("writes degrees typed as radians when it is left", () => {
    const written: number[] = [];
    render(<Harness start={0} written={written} />);
    type("45");
    expect(written).toHaveLength(1);
    expect(written[0]).toBeCloseTo(Math.PI / 4);
    expect(field().value).toBe("45");
  });

  it("puts any angle inside one turn", () => {
    const written: number[] = [];
    render(<Harness start={0} written={written} />);
    type("-90");
    expect(written[0]).toBeCloseTo((3 * Math.PI) / 2);
    expect(field().value).toBe("270");
  });

  it("goes back to the heading it had for something that is not a number", () => {
    const written: number[] = [];
    render(<Harness start={Math.PI} written={written} />);
    type("");
    expect(written).toEqual([]);
    expect(field().value).toBe("180");
  });

  it("writes nothing when the heading has not changed", () => {
    const written: number[] = [];
    render(<Harness start={Math.PI} written={written} />);
    type("540");
    expect(written).toEqual([]);
    expect(field().value).toBe("180");
  });

  it("follows the heading when it changes underneath, as an undo does", () => {
    const { rerender } = render(
      <HeadingField heading={0} onChange={() => {}} />,
    );
    rerender(<HeadingField heading={Math.PI / 3} onChange={() => {}} />);
    expect(field().value).toBe("60");
  });
});
