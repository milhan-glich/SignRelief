# 🦻 SignRelief: Real ASL Gesture Semantics (Vanilla JS Version)

**SignRelief** is an open-source, computer-vision-based assistive technology designed primarily to bridge the communication gap for deaf and hard-of-hearing individuals in post-disaster environments. By mapping real-time **American Sign Language (ASL)** handshapes and two-handed spatial interactions into formal linguistic structures, the application enables users to express critical emergency needs without relying on spoken language.

## 🤟 Supported Authentic ASL Signs

| Sign | Hands | Real ASL Handshape & Spatial Geometry | Authentic ASL Movement |
| :--- | :---: | :--- | :--- |
| **WATER** | 1 Hand | **ASL "W" handshape:** Index, middle, and ring fingers extended upward; pinky folded down and held/touched by the thumb. | Tap the index side of the "W" hand twice against the chin. |
| **HELP** | 2 Hands | **Dominant "A" (thumbs-up) fist** resting directly on top of the **non-dominant flat open palm** (facing upward). | Lift both hands upward together. |
| **DOCTOR** | 2 Hands | **Non-dominant palm facing up** exposing the inner wrist; **dominant curved fingertips** (or initialized **"D"** handshape) contacting the inner wrist pulse point. | Tap twice on the inner wrist pulse point. |

## 🧠 Core Concept: Orientation-Invariant Deterministic Formal Logic
Instead of relying on heavy data training or black-box classification models, SignRelief utilizes a deterministic **Formal Logic** layer built entirely in Vanilla JavaScript on top of MediaPipe's 21-point 3D hand landmarks (`maxNumHands: 2`).

- **Aspect-Corrected 3D Kinematics:** Evaluates finger extension and curl using PIP/DIP joint vector cosines and wrist-relative distances so flat horizontal palms and angled hands are recognized accurately regardless of rotation.
- **Scale-Normalized Spatial Relations:** Normalizes inter-hand contact distances by each hand's palm size (`dist(wrist, middle_MCP)`), supporting both left- and right-handed signers equally.
- **Temporal Memory Stack with Tap Grace Window:** Stabilizes detected ASL signs over a 1.5s confirmation window with a 350ms grace tolerance so natural ASL double-taps (`WATER`, `DOCTOR`) and brief two-hand overlap jitter (`HELP`) never break registration.

## 🛠️ Tech Stack
* **Architecture:** 100% Pure Vanilla JavaScript, HTML5, and CSS3. No backend, no build step required.
* **Computer Vision:** Google MediaPipe Hands (`maxNumHands: 2` via CDN)
* **Logic Framework:** Pure JavaScript orientation-invariant vector & two-hand spatial rule engine

## 🚀 Installation & Usage

Because modern web browsers enforce strict security policies for webcam hardware, you cannot simply double-click the `index.html` file to open it via the `file://` protocol. **You must serve it via a local development server.**

### Quick Start (Using VS Code)
1. Open the project folder in **Visual Studio Code**.
2. Install the **Live Server** extension (by Ritwick Dey) from the extensions panel.
3. Right-click on `index.html` and select **"Open with Live Server"**.
4. Your browser will open a local address (e.g., `http://127.0.0.1:5500`). Grant the requested camera permissions.

### Alternative Start (Using Python, Node, or PHP)
If you prefer terminal commands, navigate to the folder and run any local server, for example:
- **Node.js:** `npx http-server`
- **PHP:** `php -S localhost:8000`
- **Python (If installed):** `python -m http.server 8000`

## 📖 Project Structure
- `index.html`: The semantic structure, live HUD, subtitle controls, and interactive visual ASL reference guide.
- `style.css`: The responsive dark theme, progress indicator, and active-sign highlight styles.
- `app.js`: The core logic containing MediaPipe 2-hand tracking, orientation-invariant finger/thumb kinematics, real ASL classifiers (`WATER`, `HELP`, `DOCTOR`), and the temporal buffer stack.
- `ASL_INSTRUCTIONS.md`: Step-by-step illustrated ASL guide with reference photos (`assets/asl-water.jpg`, `assets/asl-help.jpg`, `assets/asl-doctor.jpg`).
