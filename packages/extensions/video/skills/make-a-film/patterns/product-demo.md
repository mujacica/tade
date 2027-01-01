# Product demo

Somebody has never seen the product. At the end they can say what it does for them.

## The scenes

1. **What is wrong today**, in their words. One line of large type. No product yet.
2. **What you do instead**: the first real thing a person does in it, recorded.
3. **What it does then**, two or three scenes: each one act and its result.
4. **The moment it is for**: the result they came for, full frame, held for two seconds.
5. **What it is**, in one sentence, and where to find it. Its name large, its address in mono.

## Captures

- A demo project with made-up names, dates that agree and counts that add up. Put the same data
  behind every capture.
- Record acts and keep stills of results. One recording is three to six seconds of the film.
- Show it working as it does now. What is planned is not in the film.

## The picture

- **Close.** A whole window is unreadable on a phone: the camera shows the 30 to 60% of it that is
  being spoken of, and never less than the words need.
- Move only when the subject moves, and arrive as it is named: `camera('#app', [{ at: 0, box: whole },
  { at: cue('claim', 'says it is done'), box: claim }])`. Two moves a scene at the most.
- A `.mark` round a thing uses the box `video_record` gave, 12 pixels outside it, from the word that
  names it until the scene ends.
- Between captures, a scene of large type on flat colour: the eye rests, and the next point is said.
- The product's own words are on its own screen. Do not write them again beside it.

## Wrong when

- It opens on a logo. It starts with the problem.
- A feature is shown because it exists.
- The pointer wanders, or two things move at once.
