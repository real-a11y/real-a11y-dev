import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

/**
 * A small form whose story has a play function, for the Semantic Timeline
 * panel: what a keyboard or screen-reader user met while the play function
 * ran, in order.
 *
 * Try:
 * 1. Open the "Semantic Timeline" tab. The play function has already run:
 *    it typed a name, pressed Tab and clicked Save, and the form said so in
 *    its status region. Each of those is a line, beside the steps the
 *    Interactions panel lists: `type`, `press`, `click`, the `focus` moves
 *    they caused and the `announce` that followed.
 * 2. No line holds the name that was typed.
 * 3. Rerun the play function from the Interactions panel: the timeline
 *    starts over.
 * 4. Use the form yourself: click the field, type, Tab to Save. What you
 *    did is listed under the play function's lines, with where focus went.
 *    Clear empties it.
 */
function SaveForm() {
  const [saved, setSaved] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        setSaved("Profile saved");
      }}
      style={{ display: "grid", gap: 8, maxWidth: 280 }}
    >
      <label>
        Display name <input name="name" />
      </label>
      <button type="submit">Save</button>
      <div role="status">{saved}</div>
    </form>
  );
}

const meta: Meta<typeof SaveForm> = {
  title: "Patterns/Timeline (play function)",
  component: SaveForm,
};

export default meta;
type Story = StoryObj<typeof SaveForm>;

export const SaveProfile: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByLabelText("Display name"), "Ada Lovelace");
    await userEvent.tab();
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(canvas.getByRole("status")).toHaveTextContent("Profile saved");
  },
};

/** A play function that fails: the timeline runs up to the failure. */
export const FailsAfterTyping: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByLabelText("Display name"), "Ada");
    await expect(canvas.getByRole("status")).toHaveTextContent("Saved");
  },
};

/**
 * A play function that calls `mount` itself and fails before it does.
 * Storybook signals that a play function plays only once it has mounted, so
 * the panel says this one threw, with nothing recorded.
 */
export const FailsBeforeMount: Story = {
  // `mount` is destructured, never called: that is what makes Storybook
  // leave the mounting to the play function.
  play: async ({ mount }) => {
    void mount;
    throw new Error("Setup failed before mount() was called");
  },
};
