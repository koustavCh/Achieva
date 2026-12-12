# Achieva task risk model

The displayed percentage estimates the chance that a student scores **below 70% on a particular task**. A 70% score is outside this event. This threshold is a demonstration choice. The fit uses **synthetic examples only** and has no measured predictive validity on real students. Use the output to demonstrate a check-in workflow. The model cannot diagnose burnout, measure ability or justify an academic penalty.

## What enters a prediction

Each student's schedule includes tasks due at or after their enrollment time in each course. A course without a recorded enrollment time keeps its full history. Work due before enrollment receives no risk estimate and contributes neither grades nor competing deadlines to other estimates.

For student $i$ and assigned task $t$, let $H$ contain that student's graded, assigned tasks in the same course whose deadlines occur strictly before $t$ and no later than the calculation time. This excludes the target grade, simultaneous tasks, future grades, and work from other students. A missing grade is omitted. A recorded zero counts.

- Convert each grade to $s_j = 100 \times \text{points}_j / \text{maximum}_j$ and bound it to 0–100. Each task has equal weight.
- For $n = |H|$, use the smoothed average $m=(\sum_{j\in H}s_j+40)/(n+0.5)$. This adds half an observation at 80%. With no history, the model uses 80% and displays that assumption.
- Define $d$ as the mean before the last graded deadline minus the mean at that deadline. Clip it to ±15 percentage points. With fewer than two distinct graded deadlines, set $d=0$.
- Count other assigned deadlines within 72 hours on either side of the task across the student's enrolled courses. Cap this count $c$ at three. This feature describes scheduled workload regardless of completion status.
- Use the task kind. The reference category is Other.

The implementation reconstructs historical estimates from today's record. Grade entry times and earlier schedule revisions are unavailable. Correcting an old grade or changing deadlines can therefore change a historical estimate. For a longitudinal evaluation, retain timestamped snapshots and the time each grade first became available.

## Fitting and scoring

The Node test constructs 2,184 combinations of means (40 to 100 in steps of 5), recent declines (−15 to 15 in steps of 5), deadline counts (0 to 3) and six task kinds. For each combination it generates 729 artificial scores using every pair of integers $a,b$ between −13 and 13, inclusive.

$$
S = m - 0.3d - 1.4c + q_{\mathrm{kind}} + a + b
$$

The assumed offsets $q$ are 0 for Other and Quiz, +2 for Assignment, −3 for Exam, −1 for Project and +1 for Lab. These are illustrative assumptions. The fitted coefficients in the next equation come from minimizing mean logistic loss for $Y=\mathbf{1}[S<70]$ plus $0.001\|\beta_{\mathrm{slopes}}\|^2/2$. The intercept has no penalty. The test uses Newton iterations and compares all fitted parameters with the values shipped in `risk.ts`.

$$
z = \beta_0 + \beta_1 (70-m)/10 + \beta_2 d/10 + \beta_3 c + \beta_{\mathrm{kind}}, \qquad
p = \frac{1}{1+e^{-z}}
$$

For consistency across the dashboard and notification rules, round $100p$ to the nearest whole percentage and bound it to 1–99%. The display categories are Low below 30%, Moderate from 30% through 59%, and High from 60%. A grade edit recomputes scores using the fitted parameters. It does not retrain the model.

**Example.** Two earlier quiz scores of 65% on separate dates give $m=(65+65+40)/2.5=68$ and $d=0$. For a quiz with no nearby deadlines, $z=-0.026614706+1.589196267(0.2)-0.006936641=0.2842879064$. The estimated probability is approximately 0.571, displayed as **57% · Moderate**.

## Verification and future validation

Run `node --test risk.test.mjs` from this directory with Node 24. The tests reproduce the fit, verify chronology, per-course enrollment boundaries and input isolation, and exercise score changes, multiple task kinds, ties and missing history.

Before relying on live alerts, define the event for each course, obtain appropriate authorization for historical data, use only information available at prediction time, and validate on later terms. Assess calibration, Brier score, discrimination, and false alert and missed alert rates. Select notification thresholds using those results and the capacity for human follow-up.
