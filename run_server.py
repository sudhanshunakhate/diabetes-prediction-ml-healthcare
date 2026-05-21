"""Run the API + static UI. Default port 8765 if 8000 is busy on your machine."""
import os

import uvicorn

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8765"))
    uvicorn.run(
        "backend.app.main:app",
        host="127.0.0.1",
        port=port,
        reload=True,
    )
