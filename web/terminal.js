// The terminal: what he typed and what came back, from the recorded steps. It invents nothing.
// The first half is pure and tested. Everything in a step is untrusted, so it only goes into textContent.

const HEAD_LINES = 5;
const TAIL_LINES = 3;

/** Long output is cut in the middle: errors stand at either end. */
export function excerpt(output) {
  const lines = output.split("\n").map((line) => line.trimEnd()).filter((line) => line !== "");
  if (lines.length <= HEAD_LINES + TAIL_LINES + 1) return lines.map((text) => ({ kind: "out", text }));
  const left = lines.length - HEAD_LINES - TAIL_LINES;
  return [
    ...lines.slice(0, HEAD_LINES).map((text) => ({ kind: "out", text })),
    { kind: "quiet", text: `... ${left} more lines ...` },
    ...lines.slice(-TAIL_LINES).map((text) => ({ kind: "out", text })),
  ];
}

/** Everything the terminal shows for these steps: [{ kind, text, step, state }]. `state` is the step's state from that line on. */
export function transcript(steps) {
  return steps.flatMap((step, index) => {
    const at = (kind, text, state = null) => ({ kind, text, step: index, state });
    const typed = (state) => at("command", step.command, state);
    const output = excerpt(step.output ?? "").map(({ kind, text }) => at(kind, text));
    const plain = (text) => text.replaceAll("`", "");
    switch (step.state) {
      case "works":
        return [typed("typing"), ...output, at("good", step.port ? `Port ${step.port} answers.` : "Works.", "works")];
      case "repaired":
        return [
          typed("typing"),
          ...output,
          at("bad", plain(step.cause ?? "It fails."), "repairing"),
          ...(step.repair?.commands ?? []).map((command) => at("repair", command)),
          at("good", step.port ? `Repaired. Port ${step.port} answers.` : "Repaired. Now it works.", "repaired"),
        ];
      case "broken":
        return [
          typed("typing"),
          ...output,
          ...step.tried.map((command) => at("repair", command, "repairing")),
          at("bad", `${plain(step.cause ?? "It fails.")}${step.tried.length > 0 ? " My repair didn't help." : ""}`, "broken"),
        ];
      case "typing":
      case "repairing":
        return [typed(step.state)];
      case "blocked":
        return [at("untyped", step.command), at("quiet", "Never got there.", "blocked")];
      case "skipped":
        // Without a reason he only read it, and the page says so once for all of them.
        if (!step.cause && step.seconds == null) return [at("untyped", step.command, "skipped")];
        return [at("untyped", step.command), ...output, at("quiet", `Not ${step.seconds == null ? "typed" : "counted"}. ${plain(step.cause ?? "")}`.trim(), "skipped")];
      default:
        return [];
    }
  });
}

/** The verdict as it stood when he was at this step, for the sweater. */
export function atStep(verdict, index, state) {
  return {
    ...verdict,
    phase: "typing",
    words: { ...verdict.words, chest: ["HOLD", "STILL"] },
    steps: verdict.steps.map((step, each) => (each < index ? step : { ...step, state: each === index ? state : "waiting" })),
  };
}

/** Was anything typed, so that there is something to watch? */
export const canPlay = (verdict) => verdict.phase === "done" && verdict.steps.some((step) => ["works", "repaired", "broken"].includes(step.state));

// ---------------------------------------------------------------- on the page

const TYPING_MS = 32;
const PAUSES = { command: 420, repair: 520, out: 45, quiet: 260, untyped: 260, good: 750, bad: 1100 };

export function createTerminal(element) {
  /** Goes up whenever something else is shown, so an old performance stops. */
  let turn = 0;
  let shown = "";

  function add({ kind, text }) {
    const line = document.createElement("div");
    line.className = `line t-${kind}`;
    line.textContent = text;
    element.append(line);
    return line;
  }
  const follow = () => {
    element.scrollTop = element.scrollHeight;
  };

  return {
    /** All of it, at once. */
    show(steps) {
      const lines = transcript(steps);
      const next = JSON.stringify(lines);
      if (next === shown) return;
      turn += 1;
      shown = next;
      element.replaceChildren();
      for (const line of lines) add(line);
      if (["typing", "repairing"].includes(lines.at(-1)?.state)) element.lastElementChild.classList.add("busy");
      follow();
    },

    /** Line by line. `onState(step, state)` hears what the sweater should show. Resolves to false when it was stopped. */
    async play(steps, onState) {
      const mine = ++turn;
      shown = "";
      element.replaceChildren();
      const pause = async (ms) => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        return mine === turn;
      };
      for (const line of transcript(steps)) {
        if (line.state) onState(line.step, line.state);
        const row = add({ ...line, text: "" });
        if (line.kind === "command" || line.kind === "repair") {
          row.classList.add("busy");
          const step = Math.max(1, Math.ceil(line.text.length / 40)); // a long command must not take all day
          for (let at = step; at < line.text.length + step; at += step) {
            row.textContent = line.text.slice(0, at);
            follow();
            if (!(await pause(TYPING_MS))) return false;
          }
        } else row.textContent = line.text;
        follow();
        if (!(await pause(PAUSES[line.kind]))) return false;
        row.classList.remove("busy");
      }
      shown = JSON.stringify(transcript(steps));
      return true;
    },

    stop() {
      turn += 1;
    },
  };
}

const SVG = "http://www.w3.org/2000/svg";
const CELL = 14;

/** 364 days as GitHub draws them: a column per week. */
export function drawCalendar(svg, days) {
  const most = Math.max(1, ...days);
  svg.setAttribute("viewBox", `0 0 ${52 * CELL - 3} ${7 * CELL - 3}`);
  svg.replaceChildren(...days.slice(0, 364).map((count, index) => {
    const cell = document.createElementNS(SVG, "rect");
    const level = count > 0 ? Math.min(4, Math.max(1, Math.ceil((4 * Math.log1p(count)) / Math.log1p(most)))) : 0;
    const place = { x: Math.floor(index / 7) * CELL, y: (index % 7) * CELL, width: CELL - 3, height: CELL - 3, rx: 2, class: `day l${level}` };
    for (const [name, value] of Object.entries(place)) cell.setAttribute(name, String(value));
    return cell;
  }));
}
