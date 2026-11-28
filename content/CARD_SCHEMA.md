# Seed card format

Seed banks live in `content/seed/<subject>[-part].json`. On startup the server upserts every card by `id`.

```json
{
  "subject": "bm-hl",
  "cards": [
    {
      "id": "bm-sole-01",
      "tile": "sole-traders",
      "type": "flash",
      "prompt": "What does unlimited liability mean for a sole trader?",
      "answer": "The owner is personally responsible for all the business's debts, so personal assets (e.g. their house) can be taken if the business fails.",
      "explain": "Sole traders are unincorporated: owner and business are the same legal entity.",
      "source": "Elliot notes: BM 1.2 and 1.4"
    }
  ]
}
```

## Fields

| field | required | notes |
|---|---|---|
| `id` | yes | Stable, unique across the subject: `<subjectprefix>-<tileprefix>-NN`. Never reuse. |
| `tile` | yes | Tile id from `content/subjects/<subject>.json`. |
| `type` | yes | `flash`, `mcq`, `short` or `calc`. |
| `prompt` | yes | Plain text. `\n` for line breaks. No markdown headings. |
| `answer` | yes | `flash`: the back of the card (1 to 3 sentences). `mcq`: the correct option, copied exactly from `options`. `short`: a full-mark model answer. `calc`: the numeric answer as a string, e.g. `"12.5"`. |
| `options` | mcq | Exactly 4 strings, one of them equal to `answer`. Distractors must be plausible (common misconceptions), similar length, no "all of the above". |
| `points` | short | Marking points, each worth 1 mark, written the way an IB markscheme would. |
| `marks` | short, calc | Total marks (short: usually 2 to 4; must equal the number of `points` or fewer). |
| `unit` | calc | Shown after the input box, e.g. `%`, `€`, `units`. |
| `tolerance` | calc | Absolute tolerance for the numeric answer (e.g. `0.05`). |
| `gen` | calc, optional | Use a built-in generator instead of fixed numbers. Then `prompt`/`answer` are ignored and numbers are randomised each time. Available: `defect_rate`, `capacity_utilisation`, `average_cost`, `profit`, `labour_productivity`, `capacity_output_needed`. |
| `explain` | yes | 1 to 2 sentences shown after answering: why the answer is right or the trap to avoid. For calc, show the working. |
| `source` | yes | Where the content comes from (file name or "IB syllabus"). |

## Quality rules

- One idea per card. Short prompts that read well on a phone.
- Use IB command-term style for `short` questions: Define, Outline, Describe, Explain, with mark counts like the real paper. Mark points must be specific.
- Ground cards in the provided notes, the October mock and the topic list. Where the notes are thin, use standard IB Business Management syllabus content, and keep the definitions in IB wording.
- Real-world examples from the notes are good (Kraft/Cadbury, Mondragon, Amul, TOMS, Grameen, Spotify/Uber, Sony/Honda).
- No trick questions. No answers that depend on information not in the prompt.
- British spelling.
