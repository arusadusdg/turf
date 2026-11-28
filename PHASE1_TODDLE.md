# Phase 1: Toddle collection (run on Elliot's PC)

The cloud session that built Turf can't reach ego-browser or Elliot's Toddle login. Run this from **Claude Code on Elliot's PC**, in a clone of this repo, with ego(lite) open and signed in to Toddle. Paste everything below the line as the prompt.

---

Use the ego-browser skill. I'm signed in to Toddle (web.toddleapp.com) in ego(lite); if I'm not, stop and ask me to sign in. This is **read-only**: never submit anything, mark anything done or post anything.

0. For each of the 5 classes below, read the class **announcements/posts** from this semester. Note anything about the semester test: topics, format, length, allowed materials, revision files or links the teacher mentions. Save these notes to `content/tests/<id>-announcements.md` (quote the teacher's words, with dates).
1. Open the "Assignments and deadlines" page and each semester test below. Save the full "Summative assessment instructions" text, word for word, to `content/tests/<id>.md`:

   | id | Toddle title |
   |---|---|
   | bm-hl | HL Business Management Semester Test |
   | bio-sl | Semester test_Biology_SL |
   | maths-aa-sl | Math AA SL semester test |
   | english-ll-sl | English L&L - Semester Test |
   | german-b-hl | Semester Test (German B) |

2. Using the test instructions and announcements as the topic list, find every file, resource or post from this semester that matches those topics (in the class files, resources, and anything linked from the announcements). Write `content/files-list.md`, listing every teacher-uploaded file related to the test topics (class, file name, date, link).
3. Download those files into `content/files/<id>/` (git-ignored). Extract their text (PDF/DOCX/PPTX) into `content/text/<id>/<file name>.md`. For PDFs, `pdftotext -layout` is fine if it's installed; otherwise use any extraction that keeps the text.
4. Don't use any site that distributes pirated IB papers.
5. Commit only `content/tests/`, `content/files-list.md` and `content/text/`, then push to `main`. The server deploys within 2 minutes, and the cloud session uses the new text to fix the topic tiles and generate cards.
