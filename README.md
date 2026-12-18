# BUNK BUDDY — Smart Attendance Calculator

BUNK BUDDY is a responsive student attendance management web application built with **HTML5**, **CSS3**, and **Vanilla JavaScript (ES6+)** for the Ascent Labs Web Development Internship (Level 1 – Task 2).

It helps students track their standing against the 75% minimum attendance threshold, calculate how many classes they can safely miss, and determine the exact number of consecutive classes needed to recover from an attendance shortage.

---

## Features

- **Smart Attendance Calculator, Semester Forecast & What-If Simulator**
  - Computes exact attendance percentage (displayed to two decimal places).
  - Evaluates status directly against your chosen threshold (`65%`, `70%`, `75%`, `80%`, or `85%`) without rounding errors.
  - **Semester-End Forecast**: Enter optional remaining semester classes to see your maximum possible percentage, minimum classes required, total semester bunk budget, and unreachable-target warnings.
  - **What-If Projection**: Simulate attending or missing upcoming classes before committing to them.
  - Interactive circular SVG progress ring with a dynamic threshold marker.
- **Multi-Subject Management (`My Subjects`)**
  - Add, edit, and delete multiple subjects with real-time validation, or load a **Sample Semester** preset from the empty state.
  - **Table & Comparison Chart Views**: Switch between the structured table and a horizontal threshold comparison bar chart.
  - **One-Click Quick Log (`+P` / `+A`)** directly from the subjects table with instant **Undo** support.
  - Live search (`/` keyboard shortcut), status filtering, and sorting (`Recently Added`, `Lowest %`, `Highest %`, `Name A–Z`).
  - Summary strip showing total subjects, subjects meeting the threshold, subjects below it, and true aggregate attendance (`sum(attended) / sum(total)`).
  - **JSON Export & Import** for backing up or transferring your subjects and timetable across browsers.
- **Weekly Timetable & Daily Impact (`#timetable`)**
  - Schedule subjects across weekdays (`Mon`–`Sat`), see the exact percentage impact if you skip today's scheduled class, and log attendance in one click.
- **Command Palette (`Ctrl+K` / `Cmd+K`)**
  - Keyboard-first quick jump across sections, subjects, theme toggle, and threshold presets.
- **Subject Details View**
  - Dedicated per-subject view with circular progress visualization, missed class count, safe bunks, recovery target, and quick `+1 Attended` / `+1 Missed` logging.
- **Persistent Browser Storage**
  - Subjects and theme preference are automatically saved in `localStorage` with validation and corruption recovery.
  - Includes a **Clear All Data** option with confirmation.
- **Accessible & Responsive UI**
  - Dark (default) and Light themes.
  - Responsive desktop table that adapts into stacked cards on mobile screens.
  - Keyboard-accessible controls, ARIA live regions, and confirmation dialogs.

---

## Calculation Formulas

- **Attendance Percentage:**
  ```
  percentage = (attended / total) * 100
  ```
- **Safe Bunk Count (when at or above 75%):**
  ```
  bunk = Math.floor(attended / 0.75 - total)
  ```
- **Recovery Classes Required (when below 75%):**
  ```
  required = Math.ceil((0.75 * total - attended) / 0.25)
  ```

---

## Project Structure

```text
bunk-buddy/
├── index.html
├── css/
│   └── style.css
├── js/
│   └── script.js
├── assets/
│   └── images/
│       └── favicon.svg
└── README.md
```

---

## Running Locally

No build step or backend is required.

1. Open `bunk-buddy/index.html` directly in a modern browser, or serve the folder with any static file server:
   ```bash
   npx serve bunk-buddy
   ```
   or with Python:
   ```bash
   python -m http.server 8080 --directory bunk-buddy
   ```
2. Open `http://localhost:8080` in your browser.
