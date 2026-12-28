# Licences of what ships

Coilbox lists everything in it that other people made, with the licence of each. To see it, open Settings, General, and then "Open source licences" under About Coilbox. The list is made during a build, so most changes need nothing from you. A check fails when something ships without an entry, and this page says what to do then.

## Where the list comes from

| Part | Source |
| --- | --- |
| Rust crates | `cargo metadata`, for macOS, Windows and Linux together |
| npm packages | The modules vite puts in the bundle and in the web workers |
| Everything else | `licences/byHand.json` |

`scripts/licences/collect.mjs` puts them together, and vite writes the result to `licences.json` in the app. Each text is stored once, however many packages share it. Nothing generated is committed. In `bun tauri dev` nothing is bundled, so the page lists every npm package that could be.

## A crate or npm package has no licence text

You see "holds no licence text", from `bun scripts/licences/check.mjs` for a crate or from `scripts/licences/licences.test.mjs` for an npm package.

1. Find the text in the package's own repository, at the commit that was published. A crate names it in `.cargo_vcs_info.json`.
2. In `licences/byHand.json`, add the address of that file to `texts` under a name of your choice.
3. Add the package, with its version, to `packages` and give it that name. If a new version replaced one that is already there, change the version and the address.
4. Run `bun scripts/licences/fetch.mjs <name>` to copy the text into `licences/texts/`.

Never type or paste a text from memory. If there is none to be found, put the reason in `noText` instead of `texts`. The page then shows the licence name alone.

## A program, picture, sound or data file has no entry

Add it to `programs` or `assets` in `licences/byHand.json`, with its path in `files`. Libraries inside a program go in its `parts`. Name an author only when the project itself does. If coilbox made the file, add its path to `own`.

Use `toConfirm` for a file whose source nobody knows yet. The test prints it, and the page leaves it out.

Data that a script reads out of RecoilEngine belongs in the `engine-data` entry. The test compares the entry with the files that say they come from the engine, and with the engine version each of them names. List a file written by hand from the engine's source under `handWritten` as well.

## A new language to colour

`src/lib/highlight.ts` names the languages and themes coilbox colours source with. A test fails until each grammar it brings in is in the `grammars` of an entry under `code`. Shiki's own packages leave the notices of the grammars out, so copy each from the grammar's repository. The [tm-grammars list](https://github.com/shikijs/textmate-grammars-themes/tree/main/packages/tm-grammars) says where each one is from.

## C and C++ code in a crate

Some crates build code from another project, such as Lua or Assimp. Add that project to `insideCrates` with the crate and the path of its licence file there. The build reads the text from the crate, so it follows the version in use. When the licence is only a comment in a source file, `start` and `end` give the beginning of its first and last line.

A licence file deeper in a crate that nothing names is added to the crate's own entry. `ignoreNested` lists folders whose code coilbox does not build.

## A new SpringMapConvNG release

The test fails when `scripts/springmapconvng-version.txt` changes. Unpack all three archives, compare their libraries with the entry's `parts`, and then change the version in the entry.
