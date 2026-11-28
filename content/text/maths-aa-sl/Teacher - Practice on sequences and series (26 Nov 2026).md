# Practice on sequences and series – 26.11.2026

The teacher's own practice sheet, handed out a week before the 2 Dec semester test (Paper 2 style, GDC allowed). Text copied from the PDF. The sheet has no answers: the worked answers below were added by Turf and checked with code. They are not the teacher's markscheme.

Notation the teacher uses: u_1, u_2, u_3, ... for terms; u_n for the nth term; S_n for the sum of the first n terms; a second sequence is called v_n; common ratio r. Command words: Find, Calculate, Write an expression, Determine if, Show that. Money in dollars ($), "annual interest rate of 5.5 %, compounded annually".

## Task 1

The fifth term, u_5, of a geometric sequence is 125. The sixth term, u_6, is 156.25.

1. Find the common ratio of the sequence.
2. Find u_1, the first term of the sequence.
3. Calculate the sum of the first 12 terms of the sequence.

## Task 2

Consider the arithmetic sequence u_1, u_2, u_3, …. The sum of the first n terms of this sequence is given by S_n = n^2 + 4n.

1. Find the sum of the first five terms.
2. Given that S_6 = 60, find u_6.
3. Find u_1.
4. Write an expression for u_n in terms of n.

Consider a geometric sequence v_n where v_2 = u_1 and v_4 = u_6.

5. Find the possible values of the common ratio r.
6. Given that v_99 < 0, find v_5.

## Task 3

A geometric sequence has a first term of 50 and a fourth term of 86.4. The sum of the first n terms of the sequence is S_n. Find the smallest value of n such that S_n > 33500.

## Task 4

Jeremy invests $ 8000 into a savings account that pays an annual interest rate of 5.5 %, compounded annually.

1. Calculate the amount of money in the savings account after: (1) 1 year; (2) 3 years.
2. Jeremy wants to use the money to put down a $ 10000 deposit on an apartment. Determine if Jeremy will be able to do this within a 5-year timeframe.

## Task 5

A 3D printer builds a set of 49 Eiffel Tower Replicas in different sizes. The height of the largest tower in this set is 64 cm. The heights of successive smaller towers are 95% of the preceding larger tower, as shown in the diagram (a row of towers getting smaller).

1. Find the height of the smallest tower in this set.
2. Find the total height if all 49 towers were placed one on top of another.

## Task 6

The Australian Koala Foundation estimates that there are about 45000 koalas left in the wild in 2019. A year before, in 2018, the population of koalas was estimated as 50000. Assuming the population of koalas continues to decrease by the same percentage each year, find:

1. the exact population of koalas in 2022;
2. the number of years it will take for the koala population to reduce to half of its number in 2018.

## Task 7

Consider the following sequence of figures. (Diagram: Figure 1 is a square with a triangular roof; Figure 2 is two such houses side by side sharing a wall; Figure 3 is three houses in a row.)

Figure 1 contains 6 line segments.

1. Given that Figure n contains 101 line segments, show that n = 20.
2. Find the total number of line segments in the first 20 figures.

## Worked answers (added by Turf, checked with code)

Task 1
1. r = u_6 / u_5 = 156.25 / 125 = 1.25.
2. u_5 = u_1 r^4, so u_1 = 125 / 1.25^4 = 51.2.
3. S_12 = u_1 (r^12 − 1)/(r − 1) = 51.2(1.25^12 − 1)/0.25 = 2775.43... ≈ 2780 (3 s.f.).

Task 2
1. S_5 = 5^2 + 4(5) = 45.
2. u_6 = S_6 − S_5 = 60 − 45 = 15.
3. u_1 = S_1 = 1 + 4 = 5.
4. d = (u_6 − u_1)/5 = (15 − 5)/5 = 2, so u_n = 5 + 2(n − 1) = 2n + 3.
5. v_2 = 5 and v_4 = 15, so r^2 = v_4 / v_2 = 3 and r = ±√3 (±1.73).
6. v_99 = v_2 r^97. v_2 > 0 and 97 is odd, so v_99 < 0 means r < 0: r = −√3. v_5 = v_4 r = 15(−√3) = −15√3 ≈ −26.0.

Task 3
u_4 = 50r^3 = 86.4, so r^3 = 1.728 and r = 1.2. S_n = 50(1.2^n − 1)/0.2 > 33500 gives 1.2^n > 135. GDC (table of S_n, or solve): S_26 = 28 368.9 and S_27 = 34 092.6, so the smallest n is 27.

Task 4
1. (1) 8000 × 1.055 = $8440. (2) 8000 × 1.055^3 = $9393.93.
2. After 4 years: 8000 × 1.055^4 = $9910.60 (not enough). After 5 years: 8000 × 1.055^5 = $10 455.68 > $10 000, so yes, he can within 5 years (at the end of year 5).

Task 5
1. Smallest tower = u_49 = 64 × 0.95^48 = 5.456... ≈ 5.46 cm.
2. S_49 = 64(1 − 0.95^49)/(1 − 0.95) = 1176.3... ≈ 1180 cm (3 s.f.).

Task 6
r = 45000/50000 = 0.9 (a 10% decrease each year).
1. 2022 is 4 years after 2018: 50000 × 0.9^4 = 32805 koalas (exact).
2. 50000 × 0.9^n = 25000, so 0.9^n = 0.5 and n = ln 0.5 / ln 0.9 = 6.58 years; the population first falls below half after 7 years (in 2025).

Task 7
Each new house adds 5 segments (1 wall, 2 roof edges, 1 floor edge, 1 top edge), so u_n = 6 + 5(n − 1) = 5n + 1.
1. 5n + 1 = 101, so n = 20 (shown).
2. S_20 = (20/2)(6 + 101) = 1070 line segments.
