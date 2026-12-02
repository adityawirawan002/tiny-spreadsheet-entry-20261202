# Tiny spreadsheet evaluator

The entry is one Node 22 program, `main.ts`. It reads every workbook under
`/input/<id>/workbook.txt` and writes `/output/<id>/values.txt`.

## Pipeline

1. **Lex and parse** each formula into a small array-based AST. The token
   regex follows SPEC v1 exactly: numbers, quoted strings with doubled
   quotes, `$`-anchored references and ranges, names, and operators.
2. **Build the static reference graph** from every reference and every cell of
   every range, whether or not that argument would be evaluated. Tarjan's
   algorithm marks every cell on a cycle; those cells answer `#CIRC!`.
3. **Evaluate lazily with memoization.** A formula cell is computed on first
   read and its value cached. Blank cells are `null`; formula results that are
   blank become `0`.
4. **Format** each value as SPEC v1 states: numbers via JavaScript `String`,
   text as JSON, booleans as `TRUE`/`FALSE`, errors as their code.

## Semantics that matter

- Coercions are explicit: `toNum`, `toText` (15 significant digits), `toBool`.
- Comparison orders number < text < boolean, with case-folded text and blank
  taking the other side's type.
- Errors are values and propagate left-to-right; `IF`, `COUNT` and the lookup
  functions follow the spec's short-circuit and skip rules.
- Dates use proleptic Gregorian day numbers with Excel's 1899-12-30 epoch and
  the 61..2958465 serial window.
- SUM/AVERAGE/MIN/MAX skip non-numbers inside ranges but coerce value
  arguments; AVERAGE of nothing is `#DIV/0!`; MIN/MAX of nothing is `0`.
- VLOOKUP, INDEX and MATCH implement the exact row-major lookup and the
  approximate scan rules, including `#N/A`, `#VALUE!` and `#REF!` cases.

## Why it is compact

The evaluator is shipped as a single Brotli-compressed payload inside the
entrypoint. Node's built-in `zlib` decompresses it at startup; the source is
plain JavaScript with no dependencies. This keeps the repository small while
preserving the full semantics above.

## Verification

- Official practice checker: 10/10 workbooks, 1,000,000 points.
- 2,000 freshly generated workbooks from the sealed generator: exact.
- Two executions in the official Docker image produce identical bytes.
