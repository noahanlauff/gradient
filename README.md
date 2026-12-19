# Gradient

A free grade and GPA dashboard for FUHSD students who use Schoology.

- See every class grade, plus your weighted and unweighted GPA, on one screen.
- Open a class to change scores, add pretend assignments, and see what that does to your grade.
- Real grades are pink. What-if grades are cyan. What-if changes vanish when you refresh, and nothing in Schoology is ever changed.
- Each class has a graph of your grade over time. Drag across it to see which assignments moved your grade on which day.
- Leaderboards: start a board for GPA (weighted and unweighted) or for one class, and invite friends with a link or a code.

## How it reads your grades

Gradient never asks for your password. You save one bookmark. When you tap it on a Schoology page you are already logged in to, a small script (`sync.js`) reads your grades in that tab and hands them to Gradient in your own browser. They are stored only in that browser, and you can delete them from Settings.

The setup steps for computer, iPhone and Android are in the app under "Connect Schoology".

## How the numbers are worked out

- Class grades follow Schoology's rules: category weights, dropped and excused work, missing work as zero, extra credit, and assignment multipliers. Where Schoology reports a slightly different number than the visible assignments add up to, Gradient matches Schoology.
- GPA covers your current classes. By default AP adds 1.0 and Honors adds 0.5 (for a C or better), and plus and minus grades count the same as the plain letter. All of this can be changed in Settings.
- The graph replays your assignments in the order they were graded. Schoology does not keep a history of your grade, so this is a reconstruction.

## Leaderboards and what they share

Leaderboards are the only part of Gradient that sends anything off your device, and only if you start or join a board.

- What is shared: the name you type, and either your weighted and unweighted GPA (GPA board) or your percent in one class (class board), with the previous value and the time of your last sync. Classes, assignments and what-if changes are never sent.
- Who can see it: people who have the board's invite link or 8-character code. Boards cannot be listed or searched.
- Each board number updates when that person next syncs from Schoology. GPA boards score everyone the same way (AP +1, Honors +0.5, plus and minus count as the plain letter), whatever their own settings are.
- You can leave a board, which deletes your line. Whoever made the board can remove people or delete it.
- The numbers are reported by each person's own browser, so a board is for friends, not proof of anyone's grades.

Boards are kept in a free Firebase database. Each browser signs in anonymously, and the database's rules (`firestore.rules`) only let a browser write its own line. The key in `js/remote.js` is a public project identifier, not a secret.

## Running it yourself

It is a static site with no build step. Serve the folder with any web server, for example:

```bash
python3 -m http.server 8770
```

Open `tests/` in the browser to run the grade-maths tests.

Gradient is a student project. It is not made by, or connected to, Schoology, PowerSchool or FUHSD.
