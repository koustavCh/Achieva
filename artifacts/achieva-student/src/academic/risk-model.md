# Achieva task risk model · v7

A signal estimates the probability of a score **strictly below 70%** on one assigned task. A result of 70% meets the target. A probability of 70% means the model puts the task in the High band. The two percentages answer different questions.

Gradebook and Risk signals compare the saved decimal points against the maximum using $10\,\text{points}$ and $7\,\text{maximum}$. For example, 5.81 out of 8.3 is exactly **70%**. If rounding to one decimal place would hide a difference, an individual score shows **<70%** or **>70%**. Equivalent fractions feed the same unrounded grade into the rankings and model.

All training outcomes are synthetic. Use this demonstrator for planning and review. It has no established accuracy for real students. It cannot establish ability or justify an academic penalty.

## Read an estimate

**How it works** explains the inputs and thresholds. **Details → Show calculation** shows the contributions for this student and task. Overview, Students, Gradebook ordering, signals, student alerts and the email queue share the same unrounded probabilities or levels. Sorting or filtering a list leaves the calculation unchanged.

| Band | Probability before display rounding | Follow-up |
| --- | --- | --- |
| Low | Below 30% | Review in the list |
| Moderate | At least 30% and below 60% | Review in the list |
| High | At least 60% | Open work can prompt a check-in |

Exactly 30% is Moderate and exactly 60% is High. A value just below a boundary that would round up displays as **<30%** or **<60%**. Very small or large probabilities display as **<1%** or **>99%**. The display uses at most one decimal place. The cutoffs are illustrative policy choices.

Past-due work can remain open for follow-up. The server restricts reminders to future deadlines, checks delivery eligibility and preserves provider receipts. A grade, including a zero, or completion removes a task from open risk. Study reminders have separate rules.

## Build the inputs

1. Include only assigned tasks in enrolled courses. The deadline must be at or after the enrollment time, where recorded. For the target student and course, use only existing grades with a deadline strictly earlier than the target and no later than the calculation time. Simultaneous grades, the target score and future deadlines do not enter the grade history.
2. Convert each observed score to a percentage $s_j=100\,\text{points}_j/\text{maximum}_j$. Give each task equal weight. Count recorded zeroes and omit missing grades. If $n$ is the number of grades, the adjusted mean is $m=(80+\sum_j s_j)/(n+1)$. This gives the starting score of 80% the weight of one observation. Label histories with fewer than three observations **Limited history**.
3. Average the scores due at the latest graded deadline to obtain $L$. Let $O$ be the average of the $k$ older grades. If $k=0$, set $d=0$. Otherwise use $d=\operatorname{clip}(O-L,-15,15)\,k/(n+1)$. A positive value means a decline. Keeping simultaneous tasks together removes dependence on their order.
4. Count other assigned tasks across the student's courses that are ungraded and incomplete and whose deadlines are within 72 hours of the target in either direction, including both endpoints. The workload $c$ is the smaller of that count and three. Filters do not hide obligations from this calculation.

## From inputs to a probability

The estimated contribution of a ten-point shortfall is $b_s=1.555670791$ in log-odds. The coefficient for a ten-point decline is $b_d=0.459380973$. First combine both changes on the grade scale. Then bound the result so a single grade can contribute at most ten points of shortfall, two at most twenty, and three or more at most thirty. This safeguard and the starting score are modeling assumptions.

$$
u=m-(b_d/b_s)d,\qquad
g=\operatorname{clip}\bigl(u,\max(40,70-10n),100\bigr).
$$

Without a bound, $b_s(70-u)/10=b_s(70-m)/10+b_d d/10$. Applying the bound after combining the inputs keeps the grade contribution monotone. Add the other terms and invert the log-odds.

$$
z=-0.018361293 + 1.555670791\,(70-g)/10 + 0.228931741\,c + b_{\rm type},
\qquad p=1/(1+e^{-z}).
$$

| Task | Type contribution |
| --- | ---: |
| Quiz or Other | 0 |
| Assignment | −0.274380227 |
| Exam | +0.391979759 |
| Project | +0.125400898 |
| Lab | −0.141179015 |

**Example from the fictional Gradebook.** For the BIO 115 Cell signaling quiz, Olivia has 16 earlier scores totaling 877 percentage points. The adjusted mean is $(877+80)/17=56.2941$. The latest grade is 53%, so $O=(877-53)/15=54.9333$. The decline is $(54.9333-53)\times 15/17=1.7059$. This gives $g=55.7904$. With one competing open task, $z=-0.01836+2.21055+0.22893+0=2.42112$. The logistic formula gives $p=0.91842$, displayed as **91.8% High**. The app retains the full precision between steps.

**Why a higher grade cannot raise risk.** Hold the dates, grade membership, completion status and other inputs fixed. Raising an older score by $h>0$ raises $m$ by $h/(n+1)$. The clipped gap can increase by at most $h/k$, so $d$ rises by at most $h/(n+1)$. Therefore $u$ increases by at least $(1-b_d/b_s)h/(n+1)>0$. Raising a latest score increases the mean and can only decrease or leave the decline unchanged. The bound is monotone in $u$. Hence $g$ cannot fall, $z$ cannot rise, and the increasing logistic function cannot give a larger probability. This also holds for tied deadlines. Adding or deleting a grade changes the inputs and can have a different effect.

## Fit and verification

Run `node --test risk.test.mjs` in this directory under Node 24 to regenerate the coefficients and check the safeguards. The application uses fixed coefficients. An edit updates its inputs without retraining.

The test crosses 13 means from 40 through 100 in steps of five, seven declines from −15 through 15 in steps of five, four workloads from zero to three and six task types. Each of the 2,184 cells has 729 synthetic scores from all integer pairs $a,b$ between −13 and 13 inclusive.

$$
S=m-0.3d-1.4c+q_{\rm type}+a+b,\qquad Y=\mathbf{1}[S<70].
$$

The generator assumes offsets of 0 for Quiz and Other, +2 for Assignment, −3 for Exam, −1 for Project and +1 for Lab. Quiz and Other therefore share the same reference contribution. Let $y_i$ be a cell's event proportion, and $x_i$ contain an intercept, $(70-m)/10$, $d/10$, $c$ and the four remaining type indicators. The fit uses the synthetic cell inputs directly. The history and sparse-data safeguards apply when scoring real or sample records.

With $z_i=x_i^\top\beta$, the objective is

$$
\frac{1}{2184}\sum_i\left[\log(1+e^{z_i})-y_i z_i\right]+\frac{0.003}{2}\sum_{j>0}\beta_j^2.
$$

The checked-in Newton solver uses gradient $X^\top(p-y)/2184+0.003D\beta$ and Hessian $X^\top W X/2184+0.003D$, where $W_{ii}=p_i(1-p_i)$ and $D$ leaves the intercept unpenalized. It reproduces all eight stored coefficients to nine decimal places.

The selected penalty gave the lowest mean squared probability error (Brier score) among five penalties (0.00003, 0.0001, 0.0003, 0.001 and 0.003), each tested with a shared or separate Quiz coefficient. Tuning used 172,800 synthetic settings with means 40.25–99.75 and declines −14.75–14.75 in half-point steps. A separate 43,200-setting grid used means 40.5–99.5 and declines −14.5–14.5 in one-point steps. Both crossed every type and workload. On that grid, the raw fit's Brier score moved from 0.105157 to 0.105111 while log loss moved from 0.330773 to 0.330920. Both grids use the same artificial generator.

## Limits and timing

A current estimate uses the record available now. Prior grade corrections, changed deadlines or other completed work can alter it. A timestamped probability and model version are saved for each newly created grade at first entry. In a batch, all new grades use the same validated record and calculation time. Corrections preserve the saved value. Deleting the grade removes it. Older records without a saved value are labeled accordingly. A grade-entry estimate cannot establish what was known several days earlier.

For a diagnostic using the 12 fictional students, assume marks become available at their deadlines, freeze the schedule and predict 72 hours before each target. Of 512 graded tasks, 115 scored below 70%. At the unchanged High cutoff v6 caught 91 with 25 false alerts and missed 24. Version 7 caught 79 with 22 false alerts and missed 36. The Brier score moved from 0.09904 to 0.09893. These data were examined while choosing the safeguards. They demonstrate a tradeoff and provide no independent validation.

Before real outreach, establish the outcome and prediction time with instructors. Capture scheduled forecasts and the exact available inputs, then validate against later authorized terms. Compare calibration, missed events and false alerts with simpler baselines, accounting for repeated students and differences across tasks. Evaluate the notification threshold against the cost of missed support and the available follow-up capacity.
