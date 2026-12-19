# Gradient

A free grade and GPA dashboard for FUHSD students who use Schoology.

- See every class grade, plus your weighted and unweighted GPA, on one screen.
- Open a class to change scores, add pretend assignments, and see what that does to your grade.
- Real grades are pink. What-if grades are cyan. What-if changes vanish when you refresh, and nothing in Schoology is ever changed.
- Each class has a graph of your grade over time. Drag across it to see which assignments moved your grade on which day.
- Each class card on the home screen shows the latest grade update: how far it moved the grade, what it was, and when.
- Groups: start a group for GPA (weighted and unweighted) or for one class, and invite friends with a link or a code. Each group has a Semester board and a This week board, and the home screen shows your place and who is just above and below you.

## How it reads your grades

Gradient never asks for your password. You save one bookmark. When you tap it on a Schoology page you are already logged in to, a small script (`sync.js`) reads your grades in that tab and hands them to Gradient in your own browser. They are stored only in that browser, and you can delete them from Settings.

The setup steps for computer, iPhone and Android are in the app under "Connect Schoology".

## How the numbers are worked out

- Class grades follow Schoology's rules: category weights, dropped and excused work, missing work as zero, extra credit, and assignment multipliers. Where Schoology reports a slightly different number than the visible assignments add up to, Gradient matches Schoology.
- GPA covers your current classes. By default AP adds 1.0 and Honors adds 0.5 (for a C or better), and plus and minus grades count the same as the plain letter. All of this can be changed in Settings.
- The graph replays your assignments in the order they were graded. Schoology does not keep a history of your grade, so this is a reconstruction.

## Groups and what they share

Groups are the only part of Gradient that sends anything off your device, and only if you start or join one.

- What is shared: the name you type, and either your weighted and unweighted GPA (GPA group) or your percent in one class (class group), with the previous value, where it stood when the week began, and the time of your last sync. Classes, assignments and what-if changes are never sent.
- Who can see it: people who have the group's invite link or 8-character code. Groups cannot be listed or searched.
- Semester board: ranked by the GPA or grade itself. Each number updates when that person next syncs from Schoology. GPA groups score everyone the same way (AP +1, Honors +0.5, plus and minus count as the plain letter), whatever their own settings are.
- This week board: ranked by how far each GPA or grade has moved since Monday at midnight, California time. It starts over every Monday, and a person shows up on it once they sync that week. In a GPA group, ties are split by the average change across classes.
- "Since" next to your place is the day this device first saw you in that place.
- You can leave a group, which deletes your line. Whoever made the group can remove people or delete it.
- The numbers are reported by each person's own browser, so a group is for friends, not proof of anyone's grades.

Groups are kept in a free Firebase database. Each browser signs in anonymously, and the database's rules (`firestore.rules`) only let a browser write its own line. The key in `js/remote.js` is a public project identifier, not a secret.

## Running it yourself

It is a static site with no build step. Serve the folder with any web server, for example:

```bash
python3 -m http.server 8770
```

Open `tests/` in the browser to run the grade-maths tests.

Gradient is a student project. It is not made by, or connected to, Schoology, PowerSchool or FUHSD.

## Auto-sync (optional, computers only)

`extension/` is a small browser extension for Chrome, Edge, Brave and Arc on a computer.
Every 5 minutes while the browser is open it takes a quick look at your own grades in
Schoology with the login the browser already has (two small requests). When something
changed, and at least every 30 minutes, it reads everything and hands it to Gradient, so
your grades and your groups stay up to date without the bookmark.

- It never sees your password, and it runs only in your own browser. There is no server.
- It talks to two sites only: `fuhsd.schoology.com` (to read) and this site (to hand over).
- If Schoology will not answer it in the background, it reads through a Schoology tab you
  have open.
- It does not work on phones. Keep using the bookmark there.

To install it, open Gradient, press the sync button and pick **Auto-sync**. The download
there is `gradient-autosync.zip`, which is the `extension/` folder zipped. After changing
anything in `extension/`, zip it again so the download matches.

`sync.js` and `extension/reader.js` share the code that reads Schoology. The part between
the `>>> reader` and `<<< reader` lines must be the same in both; a test checks this.
