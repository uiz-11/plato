# Plato v3 decisions

## T005 — Code colours and Copy

- **D80** (T005) Code is coloured with `lowlight` 3.3.0 (highlight.js 11.11.1, both pinned exactly), with only the wireframes' languages registered. Why: it returns the same kind of tree the chat already turns into elements, so no HTML string is injected, and it marks Rust's `i32`, `u8` and `Vec` as types, which C needs; `refractor` marks `i32` as a keyword, and `shiki` is about 320 KB gzipped against 37 KB.
- **D81** (T005) The library is loaded with the chat page's code, not on demand. It adds about 37 KB gzipped (114 KB minified), measured by bundling it alone; the pull request gives the number from `next build`. Lessons do not import it. Why: one chunk is small enough, and code never appears first without colours.
- **D82** (T005) A name is read in any case (`Rust` and `rust` are the same). Names map to grammars as follows: `py` Python; `js`, `jsx` JavaScript; `ts`, `tsx` TypeScript; `cpp`, `c++` C++; `cs`, `c#`, `csharp` C#; `yml` YAML; `md` Markdown; HTML uses the `xml` grammar and TOML the `ini` grammar; `bash`, `sh`, `zsh` use `bash`, and `shell`, `console` use `shell`, which reads a prompt line. Any other name, or none, is not coloured. Highlighting is never guessed from the text.
- **D83** (T005) highlight.js marks many kinds of text; the wireframes have five colours. Any kind not in this table has the colour of the text. Why: a short list is easier to read than a colour for every kind.

  | Colour   | highlight.js classes                                                                   |
  | -------- | -------------------------------------------------------------------------------------- |
  | Keywords | `keyword`, `literal`, `name` (a tag)                                                   |
  | Types    | `type`, `built_in`, `title.class_`                                                     |
  | Strings  | `string`, `regexp`, `char`                                                             |
  | Numbers  | `number`                                                                               |
  | Comments | `comment`, `quote`                                                                     |
  | Text     | `subst` (a variable inside a string), a Terminal block's prompt, and every other class |

  highlight.js calls some functions built-in too (SQL `count`, Python `print`, `echo`), so they have the colour of types.

- **D84** (T005) A block of code is the chat's own component, which `Prose` takes as an optional `pre`. Lessons give none and are unchanged, and nothing under `components/plato/tutor` imports the colouring.
