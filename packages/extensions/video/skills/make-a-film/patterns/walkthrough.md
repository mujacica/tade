# Narrated walkthrough

Somebody wants to do this one thing. At the end they can, without the film.

## The scenes

1. **What you will have at the end**, and show it done: the last still first.
2. **Where you start**: the page, whole, for two seconds, so they know it when they see it.
3. **A scene a step**, three to six: what to press, in its own words, then what happens.
4. **The one mistake people make**, if there is one.
5. **It is done**, and how you can tell.

## Captures

- One `video_record` for the whole thing, with a `still` after each step. The steps are then true to
  each other: what was typed in step two is there in step four.
- Name the element by what it says: `button:text("Save")`.
- Give each step a `hold` as long as its sentence takes, about a second for every three words.

## The picture

- Say it as it is pressed: `data-cue="save: Press Save"` starts the recording on that word, and
  `data-media-start` is the second before the act.
- Under each recording keep two stills: its first moment until it starts, its last after it ends.
- The camera starts wide and closes on the step's box 0.9 s before it is named. It opens out again
  when the result is somewhere else.
- A step number is a large figure in the corner that was empty, never over the page.
- A pause in the voice is where the page answers: `gap` 1.5 on the scene after.

## Wrong when

- The narrator says "click here". Say what the button says.
- A step happens between two scenes.
- It explains why before it has shown how.
