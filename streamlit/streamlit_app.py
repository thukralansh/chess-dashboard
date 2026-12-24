"""Read-only copy of a Chess Dashboard. dashboard.html is built by publish.py and holds everything it shows."""
from pathlib import Path
import streamlit as st

st.set_page_config(page_title="Chess Dashboard", page_icon="favicon.svg", layout="wide")
# the page has its own header and layout, so let it fill the window
st.html("""<style>
header[data-testid="stHeader"], [data-testid="stToolbar"], [data-testid="stDecoration"] {display: none}
[data-testid="stMainBlockContainer"] {padding: 0; max-width: none}
.stApp iframe {position: fixed; inset: 0; width: 100vw; height: 100dvh; border: 0}
</style>""")
st.iframe((Path(__file__).parent / "dashboard.html").read_text(encoding="utf-8"), height=900, alt="Chess Dashboard")
