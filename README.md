# Achieva

Achieva has two sample profiles inside a private, owner-only Sites workspace. After ChatGPT verifies access, select **Instructor** or **Student** to fill in the user ID, then enter its password. Use the account menu → **Sign out** before switching profiles. The login screen also has a separate link to sign out of ChatGPT.

- **Instructor** manages the roster, sections, grades and risk emails. **Preview student view** opens the selected student's workspace. Changes in the preview are saved to that student's records. **Exit student view** returns to the instructor dashboard.
- **Student** opens Maya Patel's sample record (`st-01`). The server returns that learner’s own grades and study records, plus limited information about sample peers in shared study circles. Students can update their own plans, reminders, progress and preferences. Deleting the linked learner disables the sample login. It never switches to a different student.
- Both logins use the same workspace. A session can survive a refresh in the same tab for up to eight hours. The server checks the authenticated owner and the profile on each request. Sample credentials do not grant another person access to the private site.

## First use

The first visit creates four courses and twelve fictional students with sample grades and assignments. The hosted workspace saves changes in Sites D1, including deletions, across sessions. Reloading does not restore the sample records.

- On **Instructor Overview**, the upcoming count and **View all** open the same list of future deadlines for the selected courses. Risk estimates include overdue work and count each eligible student separately.
- On **Student Overview**, **My courses** shows the selected enrollments without carrying over an old Courses search. **Average grade** compares courses and opens individual course details. The combined figure gives each recorded assessment percentage equal weight. **High-risk tasks** opens the High filter for open work. **Study plans** counts unfinished sessions across dates and opens **All plans**. The **Study planner** tab still starts with the weekly calendar.
- **Grade trends** on Student Overview groups scores by assessment type and due date. Pick 4, 6, 8 or 12 weeks and show or hide quizzes, assignments, exams, projects, labs and other assessments. Each point averages grades for the seven local dates ending on the displayed date. Weeks without a score stay blank.
- **My study plans** shows up to five unfinished sessions in time order with their course and any linked task. Checking a session completes the session only. Open work moves from **Upcoming tasks** to **Past due** at its deadline. Either list opens the exact task in **Risk signals**, where students can plan study time.
- In **Students**, add, edit or remove enrollments. New enrollments include tasks due from the time of enrollment. Select **Include past tasks** to include the course history. Existing enrollments retain their original history. Removing a student also removes that student's associated grades, plans and alerts. Deletion confirmations identify each student by name and email. When names match, staff selectors and actions also show the address. A saved student selection that no longer exists requires a new choice.
- In **Gradebook**, use **Tasks** for assessment names, deadlines and maximum points. Record, edit or delete scores in **Grades**. The header checkbox selects all matching records across pages. Search text, filters and page numbers are restored from the current browser history entry on refresh or Back. Bulk deletion checkmarks clear when leaving the page or refreshing. If some selections are unavailable, the remaining matches stay visible with a warning. If no selection remains available, clear or revise the affected filter before continuing. Review filters and the confirmation before bulk deletion.
- **Risk signals** estimates the probability of scoring below 70% per student and task. Select **Details → Show calculation** for a worked explanation. An unrounded probability of at least 60% triggers a High flag. The illustrative logistic regression was fitted to synthetic outcomes. It needs validation against authorized real outcomes before use with students. See the [model and reproducible fit](artifacts/achieva-student/src/academic/risk-model.md).
- In **Courses → Edit course → Weekly class meetings**, instructors can set the name, weekday and times for each meeting, with optional first and last dates. The course supplies the room. New sections start with no meetings. Existing sample courses retain their examples until edited or removed. Students see the schedule in Courses and Study planner. Class times follow the browser’s local clock. Achieva does not sync these times with a registrar.
- In **Study planner**, choose Day, Week, Month or All plans. Selecting a date updates the agenda. A refresh retains the date and view. The task checklist covers all dates. Search by task or course and narrow the results by deadline, assessment type and risk. **Plan time** starts an editor for that task on the selected future day.
- **Add study plan** accepts 1 to 1,440 minutes. Choose a single session or 2 to 52 daily or weekly occurrences. Each session can have its own in-app reminder. Check the end time, deadlines and conflicts across enrolled courses before saving. Overlaps are allowed. Edits and deletions affect one session by default. For a series, you can also apply them to following unfinished sessions with the same course and task.
- **View workload** opens the selected Monday–Sunday week. The planner and daily totals count the full duration of each session on its start day in the selected courses. The weekly goal covers all courses. Completing a session records study time. The risk model uses up to three other open deadlines within 72 hours on either side of the target across courses. Study minutes, goals and reminders do not change the estimate. Completing or grading a task removes it from nearby workload counts.
- If a link points to a missing or unavailable task, **Study planner** and **Alerts** explain what happened and leave the editor closed. You can still start a new plan or alert.
- In **Student**, create sessions in **Study planner**, link an optional task and choose a reminder. Use **Alerts** for standalone reminders and risk check-ins. Completing a session from Overview or the planner clears its linked alert. Reopening it restores the reminder. Moving a reminder to Personal, another course or a different task detaches it from the plan. Removing a course clears its study circle membership and favorite. A returning student may join again. Times display in the browser's time zone. In-app alerts become visible when the workspace is open or reopened.

In Students and Gradebook, sorting or changing pages keeps your deletion checkmarks. A newer saved workspace clears them, so a changed record cannot inherit a previous selection. Removing students or tasks removes their risk reminder history and delivery receipts. Inbox messages and replies are kept.

If another window saves first, Achieva cancels the stale action, closes the dialog and refreshes the records. Review the changes before trying again. **Clear filters** in Gradebook also resets the course selection.

## Returning to a record

When a full browser tab cannot save the selected student or courses, Achieva keeps the selection with the current history entry. If that entry is unavailable, sign in again and confirm the student and course filters before editing.

Search for a section with its full code, for example **CS 301 · Section 01 A · Fall 2026**. The middle dots are optional. You can also paste a task title containing a section or semester into workspace search, Study planner or Risk signals. The Gradebook label **Student marked complete** records the student’s action independently of the grading status.

Opening Gradebook from Courses keeps the requested course in the browser address. If you change courses in another tab of the app and then use Back, Gradebook asks which selection to use before it offers any grade actions. Removing the course focus keeps the current shared selection. A removed or ambiguous student link also requires a fresh choice.

Workspace search shows the match count. Choose **Show more** for another 20 matches, or add a task’s displayed date or short reference. Choosing a student again in workspace search opens a fresh view. When titles match, check the course, deadline, points and reference in Gradebook, Risk signals and the planner.

## Workspace storage

In Instructor view, open the profile menu and choose **Workspace settings** to see how much space the records and email history use. A warning appears at 80% of the 8 MB workspace budget. A rejected large update leaves the previous save intact. Capacity depends on record lengths, saved estimates and email history.

The server reads existing single-row records as before. Above 512,000 bytes, a save moves the data and outbox into owner-specific pages. The page writes and version check share one database transaction. The browser sends changes to grade pairs and any modified collections. The server validates the merged records and keeps ownership of grade-entry predictions and email history. Loading and rendering still use the full workspace, so the limit is a memory guard for this private app. Apply all pending migrations before running the updated Worker. Keep a page-aware reader when reverting code after a large workspace has been saved.

## Manage courses and sections

In **Courses**, search by course, instructor, section, room or term. Use **Add course** or **Add section** to start with an empty roster. Earlier courses show **Unassigned** until an instructor assigns a semester. Course code, section and semester together identify a section.

- **Manage enrollment** always uses the full section roster. Check or uncheck students, then review the changes. Removing an enrollment permanently clears that student's records for the section. Archive the section to retain its history.
- **Archive** hides a section from active grading, plans, alerts and risk calculations. Its students remain in the directory. **Restore** brings back its records and resumes eligible alerts. Permanent deletion is limited to empty sections.
- Open an assessment for its Gradebook records. Use the risk link to inspect the corresponding signals. Counts of students with open high risk are distinct people, who may each have several signals.
- **Compare courses** and the section breakdown use the selected population. CSV reports contain aggregate results and assessment references, without individual student records. Optional assessment weights must total 100%. Weighted analysis combines category means, redistributing weight proportionally among graded categories with positive weights. Stored scores, the standard average and the risk model stay unchanged.

### Student Courses

In **Courses**, choose a semester, status or order. **Default order** puts favorites first. Each explicit sort applies to the entire list, including favorites. **Back to courses** and browser Back restore the search, semester, status and order for that visit. A fresh **My courses** visit from Overview starts with the shared course selection and leaves the usual Courses list alone.

- **Plan** opens the editor for the selected task without changing the shared course selection. Closing the draft keeps the previous selection. Saving a plan adds study time and leaves the task open.
- Select an assessment in **Recent graded assessments** by tapping, clicking or pressing Enter or Space to read its title, deadline, points and result. Deadlines include the year. Scores that would round to 70% from below or above have the same <70% or >70% labels as the task rows. Bar lengths use unrounded percentages.
- If there are no active courses, archived sections stay hidden. A link with more than one course identifier opens a message with **Back to courses** so the student can choose the intended section.

## Compare courses and sort students

Open **All courses** and check one or more sections. Changes appear immediately. **Done** closes the menu. With two or more courses checked, staff can choose **Any selected course** for everyone enrolled in at least one, or **All selected courses** to require every checked course. **All courses** restores the unrestricted view. Each role and each student has a separate selection in the current browser tab. Filters persist across page navigation and refreshes. A workspace search for someone or something outside the selection clears the filter to reveal that result.

The **Students** table shows one column per checked course when comparing multiple courses. The search and page number return with the browser history entry. Each eligible recorded assessment percentage contributes equally to the combined average. A missing grade never counts as zero. Overview, Students and Gradebook average unrounded percentages in a stable order. Averages usually display one decimal place, with exact ties rounded up. Near 70%, a second decimal or an inequality distinguishes grades on either side of the target. A student summary shows how many grades **View grades** will open under the current filter. If a saved student falls outside the roster filters, the notice explains why and offers **Clear filters**. **No grades** means the student is enrolled and has no recorded marks for that course. **Not enrolled** means the course is outside that student's schedule. A course filter changes the view only. Editing enrollments, removing a student or deleting a task still affects the underlying records. Review the confirmation before deleting.

Choose **Advanced sorting** from the student sort menu to add, reorder or remove up to six distinct fields. Each level breaks ties from the previous level. **Apply** remembers the order for this browser tab. **Reset sorting** restores name order. Risk uses the highest probability among open tasks in the selection. Ungraded work includes submitted assessments awaiting a grade. Enrollment count includes all courses. Missing values appear last in either direction.

## Filter and sort grades

- **All students** lets you search by name or email. **All tasks** lets you search by title, task type or course, then check individual tasks or all matching tasks of a type. **Select all matching** selects the current matches, including items outside the visible portion of the menu. It keeps any other selections. **Clear selection** returns that filter to unrestricted after **Apply**. Cancel or press Escape to discard a draft.
- **All statuses** combines grading status with deadline status. Checking **Ungraded**, **Due today** and **Past due** shows work without a recorded score that is due today or already past its deadline. Each deadline passes at the specified time. **Due today** covers the rest of the current local day and **Upcoming** begins at the next local midnight.
- **Graded first** retains six quick orders. **Advanced sorting** accepts up to eight different priorities. Change the direction or use the up and down controls to resolve ties. Missing scores and risk estimates sort last. **Reset sorting** returns to the default.
- The filters restrict eligible student and task pairs. Checking a filter never marks grades for deletion. The checkbox in the table header selects all matching recorded grades across pages. Changing a filter clears that deletion selection.
- To find a task with a repeated title and deadline, paste its displayed reference into the search field on **Grades** or **Tasks**. The **Ref** prefix is optional. Existing filters still apply.
- **Tasks** keeps the shared student and course selection. Its own task search, progress links and course-wide editing stay separate from Grades search, status, task selection and sorting. Switching back to **Grades** restores those choices. Opening a task title or progress count goes directly to that task and resets grade search, status and sort. Refresh or browser Back restores the current entry. A fresh link from another page opens its own selection.
- **Add grade** and the **Grade** shortcut on Overview require an eligible student and task. Inside the editor, the student and task choices constrain each other. Points stay with their pair while the editor is open. Saving records the displayed pair. Closing the editor discards any other drafts.
- **Add task** assigns the task across the course. Review the enrollment count, including anyone outside the current selection, before saving. Search by course name or code, type or title. Repeated titles include deadlines and maximum points. Matching deadlines and points get a short reference to help identify the task. Times use the browser time zone. Choose a valid local time if the clocks skip an hour.
- Opening a task from workspace search starts a fresh view. Back returns to the earlier filters. A saved link to a removed student or task in Risk signals requires an explicit choice before other results can appear.

## Filter and sort risk signals

- Start with open work. Select one or more students, task types, statuses or risk levels. Values within a group match any selection. All active groups must match. The course filter retains the shared Any or All enrollment rule. Student view stays restricted to the current learner.
- **Open first** keeps unfinished work together. Turn it off to rank the entire list. Quick orders cover both directions of probability and due date. **Advanced sorting** supports up to seven priorities, or six in student view. Add, remove, reorder or reverse the priorities and apply the result.
- Back and refresh preserve the viewer’s search, selections, sort and expanded results. The return from Details also restores scroll position. Unavailable links require an explicit choice. **Clear risk filters** returns to open work with the same course selection. **Reset all courses** changes the shared selection.
- Details links to the exact Gradebook entry for instructors and to study planning for students with open work. Repeated tasks show extra identifiers where needed. Graded tasks show a current estimate alongside the estimate saved at first grade entry, where available.

### Student Risk signals

- Search by task name, type, course, visible reference or local deadline. Dates include the year. Both a displayed date and a date like `2026-12-14` work. A late enrollee sees the same short reference as the instructor for an otherwise identical assignment, without seeing the other assignment.
- **Deadline** filters open tasks. Past due includes the deadline itself. Due today runs from now until local midnight. The next 24 hours, 48 hours and 7 days are rolling windows, including the upper boundary. Beyond 7 days starts after 168 hours. If the status selection excludes open tasks, the deadline filter clears.
- **Deadline urgency** sorts open work into distinct groups in the order above, without a separate calendar-day group. Within each group, higher probabilities come first, followed by earlier deadlines for ties. Completed and graded work comes last. Filtering and sorting never change the regression inputs or send email.
- Opening Risk signals from a student course uses a temporary focus. Removing it returns to the shared course selection. **Reset all courses** removes both course restrictions.
- A read-only task dialog can refresh when an instructor posts a grade. Unsaved editor drafts remain protected. Marking a High alert read applies to that uninterrupted period of High risk. If it drops and returns, or the task closes and reopens at High risk, the alert can appear unread again. This does not reset an email receipt. Older untimed reads are preserved and gain a baseline at the next applicable save.

## Email delivery

**Emails → Risk reminders** starts in Preview mode. It lists one study reminder per student and task. **View** shows the message and, for pending reminders, an instructor-only explanation of the current estimate. **How reminders work** explains the rules.

- The bell and workspace settings shortcuts open **Risk reminders** even from the Inbox. Return to the Inbox to continue an unsent draft.
- Instructor, Student and the student preview check for saved changes about every 20 seconds while visible. They also check on focus, reconnection and after a save in another supported tab. Updates wait for open dialogs and saves to finish. Refreshing a preview never sends mail.
- **Opted in overall** includes students whose only courses are archived. The eligible count requires a valid address, consent and at least one active enrollment. In Delivery settings only the selected active courses count. A student enrolled in multiple qualifying courses counts once.
- Search by name, recipient address, subject, task, type, course or the displayed **Ref** for a duplicate task. The main search matches the details on each reminder. The task dropdown combines the task’s current title, its earlier recorded titles and names from visible receipts under one checkbox. Selecting it includes all matching reminders for that task ID. Old names that were never saved cannot be reconstructed. Deleting the task clears the name history.
- Select multiple students, tasks, task types and delivery statuses. The course filter uses the same Any/All enrollment rules as the roster. **All dates** filters by Created, inclusive of both local calendar dates. Use **Advanced sorting** to order by multiple fields. A change to list filters or order clears the review selection. List filters never authorize delivery.
- **Email template** offers Study check-in, Make a plan and Offer support. Preview a task and optionally add a shared plain-text note of up to 360 characters. Keep personal information out of the note. The message identifies the course, section, term when recorded, task, type and UTC deadline. Built-in text omits student names, grades and probabilities. Saving the template updates previews and waiting messages without sending. Prior attempts retain their original text.
- In **Delivery settings**, choose Manual review or Automatic and select the courses allowed to send. **Save preferences** is available in preview mode. Only selected course IDs are saved. Select new or restored sections explicitly. Archiving or deleting the last selected section disables delivery. A legacy workspace with no saved course selection retains its prior all-course behavior until preferences are saved.
- In private Sites settings, store a Resend sending key as the secret `RESEND_API_KEY`. Set `ALERT_FROM` to the sender address. For owner testing only, use `Achieva <onboarding@resend.dev>`. This sender keeps student delivery disabled. The test goes to your signed-in Sites email by default. If your Resend account uses another inbox, set the server secret `ACHIEVA_TEST_TO` to that address. Redeploy privately and refresh after changing the settings.
- In **Emails → Delivery settings**, check the masked destination and choose **Send test email**. This sends a fixed, student-free message through the same provider as reminders and leaves all settings and roster records unchanged. Repeated tests in one ten-minute window share the same provider key. Confirm arrival by matching the eight-character code in your inbox. If the result is uncertain, check the provider log before trying again.
- For student delivery, set `ALERT_FROM` to a sender on a domain verified with Resend, redeploy and repeat the inbox check. Record consent for the student's address in **Students**. Changing the address clears consent. A capitalization change preserves consent and retry history. Sample records and placeholder addresses always stay in preview.
- **Manual review** sends only after explicit confirmation. Open a single message or choose up to eight visible reminders, then **Review selected**. Expand each recipient to inspect the message. The server checks the full group before submission, rejects stale or ineligible groups and sends each eligible reminder separately. Provider results can differ across the group.
- **Automatic** can send immediately on confirmation or subsequent instructor saves. Additional reminders beyond eight per save wait under **Waiting** for review. Student saves, read-only refreshes and template edits never initiate delivery. There is no background scheduler or email delivery for personal reminders.
- An active, assigned, ungraded, incomplete task qualifies for a preview at an unrounded probability of at least 60% of scoring below 70%. The model is fitted to synthetic data. Past-due reminders remain reviewable. Only future deadlines qualify for submission. The server checks the deadline again before delivery and permits retries for less than 23 hours after the first attempt, with the same provider key and unchanged content. Check the provider log before retrying uncertain deliveries. **Accepted** means the provider accepted the email for delivery. It does not establish inbox placement or reading.
- An open instructor workspace checks interrupted sends when their 90-second reservation expires. This check never resends a message. Failed reminders retain the original task, course and due date when recorded. Search also recognizes the current names. Retry eligibility follows the current assignment and consent.
- Dropping a course hides earlier records. Re-enrollment preserves acceptance and retry history for the same student and task. Deleting either record permanently clears that history.

A changed deadline reopens the affected in-app risk and due alerts. This does not resend an accepted email. When a deadline changes the set of open high-risk tasks, the instructor view refreshes email previews with a read-only request. A preview refresh never sends email.

## Instructor inbox and replies

Open **Emails → Inbox** to read messages addressed to the configured sender. **Refresh** retrieves the newest page. **Load older messages** extends the local list. Search matches senders, addresses and subjects on the loaded pages. Incoming HTML is converted to text. Attachment names and sizes are informational. The inbox reflects messages available in Resend and does not archive incoming bodies.

Choose a message, then **Reply → Review reply**. Check the address, especially if the sender specified a different Reply-To. **Edit reply** returns to the draft. **Send reply** sends one real, plain-text message even when reminders are in Preview. A provider receipt confirms acceptance. Only an inbox check verifies arrival. Unsent drafts stay in memory while switching between Inbox and Risk reminders and are cleared on leaving Emails or reloading.

- Keep the Site private. Set the secret `ACHIEVA_INBOX_OWNER` to the owning instructor’s trusted Sites user ID. Only this owner with an active instructor grant can read mail or reply. Student profiles and the student preview have no inbox.
- Enable receiving on the verified sender domain in Resend. Keep outbound `RESEND_API_KEY` separate. Configure a dedicated receiving key as the Site secret `RESEND_INBOX_API_KEY`, or set `ACHIEVA_INBOX_WRAP_KEY` to a new 32-byte random secret encoded in base64 and connect the receiving key once via the private Inbox. Resend currently requires Full access for reading. Achieva uses that credential for fixed receiving endpoints only.
- The one-time form validates incoming mail access, then seals the key with AES-256-GCM and binds it to the owner and mailbox. Keep the wrapping secret stable. To rotate, set an overriding `RESEND_INBOX_API_KEY` secret, redeploy and verify the inbox before revoking the old receiving key at Resend. Never put credentials in source or browser storage.
- Read markers and reply attempts (including recipient and text) live in separate owner-scoped tables. Successful replies appear under the original message. After an interruption, Achieva checks the thread once. Cancelling a draft leaves unresolved attempts visible. If you see **Send unconfirmed**, refresh the thread first. Choose **Reopen reply → Review reply → Retry reply** to reuse the original provider request for up to 23 hours, even after a reload. Achieva blocks a new request for the same message, recipient and text while the original is unresolved or was accepted in the last 23 hours. If historical records show another matching attempt within the same delivery window or another unresolved copy, Achieva disables retry. Check the provider log before following up in that case or after the retry window closes. Inbox operations never change reminder consent, records, or workspace versions.

## Development

Use Node 24 and the pinned pnpm version.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm dev
```

The development server uses temporary SQLite data, a local identity and disabled delivery. Restarting it resets the data. Use fictional records for testing. In local development only, the user IDs are `instructor` and `student` and their passwords are `local-instructor` and `local-student`.

The private Worker uses the secret bindings `ACHIEVA_INSTRUCTOR_HASH` and `ACHIEVA_STUDENT_HASH`. Each holds a separate 32-character random hexadecimal salt, a colon and a 64-character lowercase hexadecimal PBKDF2-SHA256 result (100,000 iterations, UTF-8 password and salt text). Never place hosted passwords in the repository. Migration 0002 adds the profile session table without modifying academic records.

```sh
corepack pnpm test:achieva
corepack pnpm build
```

The full build checks types and bundles the app. For a focused release build, run `corepack pnpm build:sites`. The Vite app lives in `artifacts/achieva-student`. The Worker in its `server` folder serves the app and validates workspace changes. The release artifact is `dist/server/index.js`. The Sites checkout supplies its own hosting manifest with D1 binding `DB`. Generate schema changes via `corepack pnpm db:generate` and include the root `drizzle` migrations when packaging. The Worker relies on authenticated Sites identity headers. Keep this deployment owner-only.

The original imported ZIP, old static-host configuration, API scaffold and mockup sandbox are retained for reference. The private app requires its Worker and database.
