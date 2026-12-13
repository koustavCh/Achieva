# Achieva

Achieva has two sample profiles inside a private, owner-only Sites workspace. After ChatGPT verifies access, select **Instructor** or **Student** to fill in the user ID, then enter its password. Use the account menu → **Sign out** before switching profiles. The login screen also has a separate link to sign out of ChatGPT.

- **Instructor** manages the roster, sections, grades and risk emails. **Preview student view** opens the selected student's workspace. Changes in the preview are saved to that student's records. **Exit student view** returns to the instructor dashboard.
- **Student** opens Maya Patel's sample record (`st-01`). The server returns that learner’s own grades and study records, plus limited information about sample peers in shared study circles. Students can update their own plans, reminders, progress and preferences. Deleting the linked learner disables the sample login. It never switches to a different student.
- Both logins use the same workspace. A session can survive a refresh in the same tab for up to eight hours. The server checks the authenticated owner and the profile on each request. Sample credentials do not grant another person access to the private site.

## First use

The first visit creates four courses and twelve fictional students with sample grades and assignments. The hosted workspace saves changes in Sites D1, including deletions, across sessions. Reloading does not restore the sample records.

- On **Overview**, the upcoming count and **View all** open the same list of future deadlines for the selected courses. Students see only their open tasks. Risk estimates include overdue work and count each eligible student separately.
- In **Students**, add, edit or remove enrollments. New enrollments include tasks due from the time of enrollment. Select **Include past tasks** to include the course history. Existing enrollments retain their original history. Removing a student also removes that student's associated grades, plans and alerts. Deletion confirmations identify each student by name and email. When names match, staff selectors and actions also show the address. A saved student selection that no longer exists requires a new choice.
- In **Gradebook**, use **Tasks** for assessment names, deadlines and maximum points. Record, edit or delete scores in **Grades**. The header checkbox selects all matching records across pages. Search text, filters and page numbers are restored from the current browser history entry on refresh or Back. Bulk deletion checkmarks clear when leaving the page or refreshing. If some selections are unavailable, the remaining matches stay visible with a warning. If no selection remains available, clear or revise the affected filter before continuing. Review filters and the confirmation before bulk deletion.
- **Risk signals** estimates the probability of scoring below 70% per student and task. Select **Details → Show calculation** for a worked explanation. An unrounded probability of at least 60% triggers a High flag. The illustrative logistic regression was fitted to synthetic outcomes. It needs validation against authorized real outcomes before use with students. See the [model and reproducible fit](artifacts/achieva-student/src/academic/risk-model.md).
- In **Student**, create sessions in **Study planner**, link an optional task and choose a reminder. Use **Alerts** for standalone reminders and risk check-ins. Completing a session from Overview or the planner clears its linked alert. Reopening it restores the reminder. Moving a reminder to Personal or another course detaches it from the plan. Removing a course clears its study circle membership and favorite. A returning student may join again. Times display in the browser's time zone. In-app alerts become visible when the workspace is open or reopened.

If another window saves first, Achieva cancels the stale action, closes the dialog and refreshes the records. Review the changes before trying again. **Clear filters** in Gradebook also resets the course selection.

## Returning to a record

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

## Compare courses and sort students

Open **All courses** and check one or more sections. Changes appear immediately. **Done** closes the menu. With two or more courses checked, staff can choose **Any selected course** for everyone enrolled in at least one, or **All selected courses** to require every checked course. **All courses** restores the unrestricted view. Each role and each student has a separate selection in the current browser tab. Filters persist across page navigation and refreshes. A workspace search for someone or something outside the selection clears the filter to reveal that result.

The **Students** table shows one column per checked course when comparing multiple courses. The search and page number return with the browser history entry. Each eligible recorded assessment percentage contributes equally to the combined average. A missing grade never counts as zero. Overview, Students and Gradebook average unrounded percentages in a stable order. Displayed averages round to one decimal place, with exact ties rounded up. **No grades** means the student is enrolled and has no recorded marks for that course. **Not enrolled** means the course is outside that student's schedule. A course filter changes the view only. Editing enrollments, removing a student or deleting a task still affects the underlying records. Review the confirmation before deleting.

Choose **Advanced sorting** from the student sort menu to add, reorder or remove up to six distinct fields. Each level breaks ties from the previous level. **Apply** remembers the order for this browser tab. **Reset sorting** restores name order. Risk uses the highest probability among open tasks in the selection. Ungraded work includes submitted assessments awaiting a grade. Enrollment count includes all courses. Missing values appear last in either direction.

## Filter and sort grades

- **All students** lets you search by name or email. **All tasks** lets you search by title, task type or course, then check individual tasks or all matching tasks of a type. **Select all matching** selects the current matches, including items outside the visible portion of the menu. It keeps any other selections. **Clear selection** returns that filter to unrestricted after **Apply**. Cancel or press Escape to discard a draft.
- **All statuses** combines grading status with deadline status. Checking **Ungraded**, **Due today** and **Past due** shows work without a recorded score that is due today or already past its deadline. Each deadline passes at the specified time. **Due today** covers the rest of the current local day and **Upcoming** begins at the next local midnight.
- **Graded first** retains six quick orders. **Advanced sorting** accepts up to eight different priorities. Change the direction or use the up and down controls to resolve ties. Missing scores and risk estimates sort last. **Reset sorting** returns to the default.
- The filters restrict eligible student and task pairs. Checking a filter never marks grades for deletion. The checkbox in the table header selects all matching recorded grades across pages. Changing a filter clears that deletion selection.
- **Tasks** keeps the shared student and course selection. Its own task search, progress links and course-wide editing stay separate from Grades search, status, task selection and sorting. Switching back to **Grades** restores those choices. Opening a task title or progress count goes directly to that task and resets grade search, status and sort. Refresh or browser Back restores the current entry. A fresh link from another page opens its own selection.
- **Add grade** and the **Grade** shortcut on Overview require an eligible student and task. Inside the editor, the student and task choices constrain each other. Points stay with their pair while the editor is open. Saving records the displayed pair. Closing the editor discards any other drafts.
- **Add task** assigns the task across the course. Review the enrollment count, including anyone outside the current selection, before saving. Search by course name or code, type or title. Repeated titles include deadlines and maximum points. Matching deadlines and points get a short reference to help identify the task. Times use the browser time zone. Choose a valid local time if the clocks skip an hour.
- Opening a task from workspace search starts a fresh view. Back returns to the earlier filters. A saved link to a removed student or task in Risk signals requires an explicit choice before other results can appear.

## Filter and sort risk signals

- Start with open work. Select one or more students, task types, statuses or risk levels. Values within a group match any selection. All active groups must match. The course filter retains the shared Any or All enrollment rule. Student view stays restricted to the current learner.
- **Open first** keeps unfinished work together. Turn it off to rank the entire list. Quick orders cover both directions of probability and due date. **Advanced sorting** supports up to seven priorities, or six in student view. Add, remove, reorder or reverse the priorities and apply the result.
- Back and refresh preserve the viewer’s search, selections, sort and expanded results. The return from Details also restores scroll position. Unavailable links require an explicit choice. **Clear risk filters** returns to open work with the same course selection. **Reset all courses** changes the shared selection.
- Details links to the exact Gradebook entry for instructors and to study planning for students with open work. Repeated tasks show extra identifiers where needed. Graded tasks show a current estimate alongside the estimate saved at first grade entry, where available.

## Email delivery

**Emails** shows previews by default. Live sending requires all of the following.

1. Configure the server secret `RESEND_API_KEY` and a verified sender address in `ALERT_FROM` on the private Site. Keep credentials out of source control and the browser.
2. Confirm the student has agreed to email at the recorded address and select the consent checkbox on the student record. Changing the address clears consent. Changing only capitalization or surrounding whitespace keeps the original choice. Sample students always stay in preview.
3. Review eligible messages and enable live delivery in **Emails**. Saving the setting can send eligible pending alerts immediately.

On an instructor save, the server checks high-risk tasks that are ungraded and incomplete. Only tasks with future deadlines qualify for email. Overdue reminders can still be reviewed in the workspace. The server checks the deadline again before sending or retrying. It records provider acceptance once per student and task, retains a retry key, and attempts up to eight messages per save. Additional reminders appear under **Waiting**. Use **Review and send** and confirm **Send reminder** to authorize an eligible first attempt. The 23-hour window for retrying a failed delivery begins at the first delivery claim. **Emails** distinguishes consent from eligibility and explains why sample and placeholder addresses stay in preview. Review failures in **Emails**. Check provider logs before retrying interrupted sends. A receipt indicates provider acceptance only. Dropping a course hides earlier delivery records. Re-enrollment preserves acceptance and retry history for the same student and task. Deleting either record permanently clears that history. There is no background timer or email delivery for personal reminders. Previews omit scores and names from the message body.

A changed deadline reopens the affected in-app risk and due alerts. This does not resend an accepted email. When a deadline changes the set of open high-risk tasks, the instructor view refreshes email previews with a read-only request. A preview refresh never sends email.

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
