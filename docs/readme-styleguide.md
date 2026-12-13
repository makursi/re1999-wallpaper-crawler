# README Style Guide

This guide governs the repository's product document, `README.md`. It applies
[Google's README style guide](https://google.github.io/styleguide/docguide/READMEs.html)
as principles, not as a template: it prescribes no section skeleton and no
section order.

## Name and location

- The product document is `README.md`, at the repository root.
- It is never inside a documentation directory.
- It is the only product document: the program is run from the repository, so
  there is no second language variant and no screenshot of a page.

## The points

A product document contains or points to all six:

1. What the product is and what it does.
2. How to operate it: its one configuration line, and every command copyable and
   runnable verbatim.
3. Where its data lives.
4. The licence's statement that the wallpapers belong to the official site and
   that this project neither stores nor distributes them.
5. Where to ask, as a link to the repository's issue tracker.
6. Links to the repository's documentation.

## Prose

- One step per line; number the steps when their order matters.
- Every command in backticks and copyable verbatim.
- No adjective that promises: state what the program does, not how well it does
  it.
- One fact in one place; a repeated fact is a contradiction waiting to happen.
- Short sentences, no preamble: a section's first line states its fact.

## Retired vocabulary

- A product document names the product and its operations, never a population:
  `玩家`, `使用者`, `开发者`, `player`, `players`, `developer`, `developers` are
  retired. This rule is their only occurrence in this guide; an occurrence in a
  product document fails its contract.

## Where this reading departs from the source

- The document carries no status version: the program is run from the
  repository, and there is no install, update, uninstall or release to describe.
- `docs/notes/README.md` and `docs/adr/README.md` are indexes under their own
  conventions, so these rules do not govern them.
- The document contract holds the commands the reader runs, the configuration
  line, the data locations, the tracker link and the retired words; the rest of
  the points stays a review rule.

## The check a README change is held to

- The points are present or pointed to.
- The commands the document teaches exist as `package.json` scripts, and no
  command of the removed Console, build or release survives.
- The retired vocabulary is absent.
- `pnpm test` is green.
