// What ink_canvas_guide returns: how to draw a chat's system so a stranger gets it in a minute.
// The layout recipe is what proved itself on real boards: Ink keeps objects apart by their stated
// sizes, owns a frame's contents by geometry alone, and places every new object clear of the rest.

export const GUIDE = `# Drawing this chat's system on the canvas

The board is a picture of the system this chat designs or builds, for someone who has not read the chat. In a minute they should know what the parts are, how a request or a change moves through them, and what is done and what is not. Draw the system, never the conversation.

## What reads from afar
With the whole board in view, only the title, the frame headings and the frame colours can be read. Make them tell the story: read left to right, the headings should say how the system works ("Claim", "Composition", "Providers", "Cloud"). Everything else is for when someone zooms in.

## Shape of the board
1. Title, top left: ink/text {text: "<system name>", size: "display", bold: true}, at {x: 0, y: 0}, size {w: 1400, h: 96}. Under it (below, gap 8): ink/text {size: "lg", tone: "muted"}, size {w: 1400, h: 40}: one sentence on what it does and for whom.
2. The flow row: 3 to 6 frames, left to right in the order a request, a change or data moves. One layer or subsystem per frame:
   - label "01 · ENTRY", "02 · CONTROL PLANE" and so on;
   - fill, in order: "ultra", "violet", "cyan", "green", "amber", "slate" (red is for risk, never a layer);
   - first inside it, a heading: ink/text {text: "<the layer in 1 to 3 plain words>", size: "2xl", bold: true}, size {w: <frame width - 48>, h: 56}. It must fit on one line, or its second line covers what is below: at most 12 characters in a one-column frame, 26 in a two-column one;
   - then its components: at most 6 per column and 2 columns per frame. A bigger layer becomes two frames.
3. The supporting row, 160 below the tallest flow frame, left to right, no fill: "PATH · <HOW X BECOMES Y>" when the main path is not obvious, "KEYS AND SECRETS", "CONFIG AND PROMPTS", the trackers, then "LEGEND". Each starts with a one-line 2xl heading too ("Path", "Keys", "Prompts", "Security", "Legend").

## Sizes
Ink keeps objects apart by their stated size; it never measures text. Notes and tasks grow to fit their words, so text longer than these limits spills over whatever is below.
- Note: size {w: 328, h: 136}. Title at most 4 words, body at most 110 characters, meta at most 40.
- Task: size {w: 328, h: 72}, text at most 70 characters.
- PR chip: size {w: 104, h: 30}. Three fit under a note.
- Frame: 24 of padding on every side. Width 376 for one column, 728 for two. Height: generous at first (200 per component), fitted at the end.

## Build in this order
Ink places each new object clear of everything already on the board, a frame owns only what sits fully inside it, and moving a frame leaves its contents behind. Re-placing objects later cascades into everything nearby. So build once, in this order, and never move a frame that has contents:
1. Plan first: the frames, each frame's components, each component's PRs.
2. One write: the title, the subtitle and every flow frame, the first below the subtitle (gap 96, align "left") and each next rightOf the previous (gap 120, align "top"), at its final width. Nothing else.
3. One write per frame: its heading, then its components and their chips, placed as in Placing.
4. Fit the flow frames: ink_canvas_read {geometry: true}, then set each frame's height so its bottom sits 24 below its lowest object.
5. One write: the supporting frames, the first at {x: 0, y: <bottom of the tallest flow frame + 160>}, each next rightOf the previous (gap 120, align "top"). Then fill each one (one write each) and fit them.
6. Last, one write with every connection. Lines drawn earlier become obstacles for everything placed after them.
7. ink_canvas_read {geometry: true} and check: nothing overlaps, every object is inside its frame, no frame has empty space at its bottom.
If a frame comes out wrong, delete its contents and redo that frame. Never nudge objects one by one.

## Placing
Chain every object to the one before it. Do not use flow "grid": in a frame that already holds something it fills gaps and loses the order.
- The heading: {in: <frame>, flow: "column"}.
- The first object under it: {below: <heading>, gap: 16, align: "left"}.
- A note's chips: the first {below: <note>, gap: 8, align: "left"}, each next {rightOf: <previous chip>, gap: 8}; a fourth starts a new row below the first (gap 8).
- The next object in a column: {below: <its last chip, or the note itself>, gap: 24, align: "left"}.
- A second column: its first object {rightOf: <the first object of column one>, gap: 24, align: "top"}, then down from there.

## Components
One ink/note@1 per component:
- title: its name as the code names it.
- body: one sentence on what it does.
- meta: where it lives: "Deployment · crossplane-system", "compositions/db.yaml", "Lambda · eu-west-1".
- tone: default for most; "accent" for the one or two to look at first; "caution" for planned or not built yet; "critical" for a known risk.
Fold small parts into the body of the component they belong to. About 30 components is the most a board can carry.

## PR chips
Every component a PR built or changed gets one chip per PR, right under it:
ink/button@1 {action: "link", url: "<the PR's GitHub URL>", label: "#<number>", variant: "outline", tone: "accent"}, size {w: 104, h: 30}.
The plugin keeps each chip's label and colour in step with GitHub: merged green, open blue, draft amber, closed grey. You only add chips. With more than 6 PRs on one component, chip the 6 that shaped it most.

## Connections
- {op: "connect"}, shape "orthogonal", label: what moves, in 1 to 3 words ("claim", "XR spec", "IRSA token").
- Only inside one frame or between neighbouring frames. Inside a frame, connect objects side by side: stacked ones are only 24 apart, too close for a label. A line that crosses another frame or the whole board is noise: for anything farther, name the other side in words instead ("used by Gateway", "loaded by Agent runtime").
- Solid for runtime calls and data; style "dashed" for references, such as a mounted config or a secret reference. Tone "critical" only for paths that matter for security.
- About 15 lines on the whole board. Leave out any line that teaches nothing.

## Keys and secrets
One note per key:
- title: the key's name ("OPENAI_API_KEY").
- body: its chain, with arrows: "Bitwarden bot/openai → ExternalSecret → Secret bot-env → env var".
- meta: who uses it ("used by Agent runtime").
- tone "critical" if it reaches more than it should.
NEVER write a secret's value, a token, a password or a URL that carries credentials. Names and paths only.

## Config and prompts
One note per source of behaviour (system prompts, instruction files, config maps, feature flags): title what it is, body what it controls and who loads it, meta the exact path or object ("prompts/behaviour.md", "ConfigMap bot-prompts").

## Trackers
For lists the chat works through: security points, migration steps, launch checks.
- One frame per list, two columns wide (three, 1080 wide, beyond 20 items), labelled "SECURITY · 18 OF 42 RESOLVED", with the heading "Security".
- Under the heading, ink/metric@1 {label: "Resolved", value: "18 / 42", detail: "as of <date>"}, size {w: 328, h: 96}.
- Then one ink/task@1 per item, in two columns (see Placing). text: "<id> · <the point in a few words> (<component>)".
  - resolved: done true.
  - in progress: done false, tone "caution".
  - open and serious: done false, tone "critical".
- Order: critical first, then in progress, then the rest, then done.
- When an item's status changes, update that task (done, tone), the frame's label and the metric in the same write.

## Path
When the main path is not obvious, one ink/text {size: "md"} per step, size {w: 640, h: 32}: "1 · <what happens>", at most 90 characters each, in one column.

## Legend
One short ink/text line per fill, tone and line style you used.

## Operations (the ops of ink_canvas_write)
- create: {"op": "create", "ref": "gw", "type": "ink/note@1", "props": {...}, "place": {...}, "size": {"w": 328, "h": 136}}
- connect: {"op": "connect", "from": "gw", "to": "#a7f2", "label": "claim", "shape": "orthogonal", "style": "dashed", "arrow": "end", "tone": "critical"}
- update props: {"op": "update", "id": "#a7f2", "props": {...}}; resize: {"op": "update", "id": "#a7f2", "size": {"w": 728, "h": 900}}; move: {"op": "update", "id": "#a7f2", "place": {...}}
- delete: {"op": "delete", "id": "#a7f2"} (a frame's contents survive it)
- reparent: {"op": "reparent", "id": "#a7f2", "parent": "#f2c1"}
- place, one of: {"in": "#f", "flow": "column"} · {"rightOf": "#x", "gap": 24, "align": "top"} · {"below": "#x", "gap": 24, "align": "left"} · {"leftOf": "#x"} · {"above": "#x"} · {"at": {"x": 0, "y": 0}}
- A ref works only within its own write. Later writes use the handles the write returned ("gw" → "#a7f2").
- Width and height go in size, never in props. ink_canvas_schema gives any type's exact props.

## How to write
- Read the board first (ink_canvas_read). Change existing objects by their handles. Never redraw or duplicate.
- A failed write changes nothing: fix the operation it names and send it again.
- Coordinates only for the title and the first supporting frame. Everything else is placed relative to something.
- Short words: sentence case, one sentence per body, no emoji.
- Keep it current. Whenever this chat changes the design, a component, a PR or a tracked item's status, update the board in the same turn, and say in one line what you changed.
`;
