# How to download, install, and run the Diabetes Detection System

This project is a **Python** backend (FastAPI) with a **static web UI** (HTML/CSS/JS). Follow the steps in order.

---

## 1. Prerequisites

- **Python 3.10 or newer** ([python.org/downloads](https://www.python.org/downloads/))
- **pip** (usually installed with Python; confirm with `python -m pip --version`)
- A modern **web browser** (Chrome, Edge, Firefox, etc.)

Optional:

- **Git** if you clone the repository ([git-scm.com](https://git-scm.com/))

---

## 2. Get the project files

### Option A — Clone with Git

```bash
git clone <repository-url>
cd health
```

(Use the actual URL your team provides, or your fork.)

### Option B — Download ZIP

1. Download the project ZIP from your source (GitHub **Code → Download ZIP**, or shared folder).
2. Extract it to a folder, e.g. `C:\Users\You\Downloads\health`.
3. Open a terminal in that folder (`cd` to the folder that contains `requirements.txt` and `run_server.py`).

---

## 3. Create a virtual environment (recommended)

This keeps dependencies isolated from other Python projects.

**Windows (PowerShell or Command Prompt):**

```bat
python -m venv .venv
.venv\Scripts\activate
```

**macOS / Linux:**

```bash
python3 -m venv .venv
source .venv/bin/activate
```

Your prompt should show `(.venv)` when the environment is active.

---

## 4. Install all dependencies (one command)

From the **project root** (same folder as `requirements.txt`):

```bash
python -m pip install --upgrade pip
pip install -r requirements.txt
```

This reads `requirements.txt` and downloads/installs every package the app needs (FastAPI, Uvicorn, NumPy, pandas, scikit-learn, etc.).

If `pip` is not found, use `python -m pip` instead.

---

## 5. Train the machine learning model (first-time setup)

The API loads a trained model from `backend/models/`. If you do not have a model file yet, train once:

```bash
python backend/app/ml/train_model.py
```

This may download public datasets and write the classifier plus metadata under `backend/models/`.  
Training can take a few minutes depending on your machine and network.

If a model already exists and you only updated the UI, you can **skip** this step.

---

## 6. Start the web server

From the **project root**, with the virtual environment **activated**:

```bash
python run_server.py
```

By default the app listens on **port 8765**. You should see Uvicorn log lines such as `Uvicorn running on http://127.0.0.1:8765`.

### Change the port (optional)

**Windows:**

```bat
set PORT=8000
python run_server.py
```

**macOS / Linux:**

```bash
export PORT=8000
python run_server.py
```

---

## 7. Open the application in your browser

Visit:

- **http://127.0.0.1:8765/**  
  or  
- **http://localhost:8765/**

Use the navigation links: **Home**, **Predict**, **History**, **Insights**, **About**.

- **Predict** — enter values or upload CSV/JSON.
- **History / Insights** — use saved “last prediction” from the same browser origin.

Always open the app through this **http://localhost** address (not `file://` HTML files) so the browser can talk to the API and use **local storage** consistently.

---

## 8. Stopping the server

In the terminal where Uvicorn is running, press **Ctrl+C**.

Deactivate the virtual environment when done:

```bash
deactivate
```

---

## Optional: environment variables

| Variable | Purpose |
|----------|---------|
| `PORT` | HTTP port (default `8765`) |
| `GROQ_API_KEY` | Optional richer AI text for recommendations (Groq) |
| `OLLAMA_HOST`, `OLLAMA_MODEL` | Optional local Ollama LLM |
| `HF_API_TOKEN`, `HF_MODEL` | Optional Hugging Face Inference |
| `USE_KAGGLEHUB`, `KAGGLEHUB_DATASETS` | Training data sources (see `backend/app/ml/data_sources.py`) |

The app runs without these; recommendations fall back to built-in text.

---

## Troubleshooting

- **`ModuleNotFoundError`** — Run `pip install -r requirements.txt` again from the project root with the venv activated.
- **`Address already in use`** — Another program uses the port; set `PORT` to a different number or stop the other process.
- **Predict / History empty or API errors** — Ensure the server is running and you use **http://127.0.0.1:&lt;port&gt;**, not opening `*.html` directly from disk.
- **Model missing** — Run `python backend/app/ml/train_model.py` once.

---

## Quick reference

| Step | Command |
|------|---------|
| Create venv | `python -m venv .venv` |
| Activate (Windows) | `.venv\Scripts\activate` |
| Activate (macOS/Linux) | `source .venv/bin/activate` |
| Install deps | `pip install -r requirements.txt` |
| Train model | `python backend/app/ml/train_model.py` |
| Run app | `python run_server.py` |
| Open UI | http://127.0.0.1:8765/ |
