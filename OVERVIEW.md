# Flow MCP: what it is and what it does

*A plain-English guide. Updated 12 December 2026.*

---

## What this actually is

**There is no website, no cloud service, and no account to sign up for.**

Everything here is a small program sitting on your own computer (a Mac or a Windows PC) in the folder
`~/flow-mcp`. When it runs, it opens a private Chrome window, signs into Google
Flow as you, and clicks Flow's real buttons, the same ones you'd click
yourself. Nothing is hosted anywhere else. Nothing leaves your machine except
the ordinary traffic between that Chrome window and Google.

Three abbreviations you'll see, spelled out once:

- **MCP: Model Context Protocol.** The standard that lets an AI assistant use
  outside tools. Claude, Codex (OpenAI's coding assistant), and Antigravity
  (Google's coding app) all speak it, which is how any of them can operate
  Flow on your behalf.
- **CDP: Chrome DevTools Protocol.** A remote-control channel that Chrome
  already ships with, normally used by developers to inspect pages. The program
  uses it to move the mouse and click inside that private Chrome window.
- **API: application programming interface.** Google sells one for video
  generation, billed per use. **We deliberately do not touch it.** Everything
  here spends Flow's own credits: 50 free a day with any Google account, more with a paid Google AI plan.

### How a request travels

1. You ask Claude, Codex, or Antigravity for something via MCP.
2. The program on your computer receives it and works out the exact steps.
3. It drives the private Chrome window: typing the prompt, choosing the
   settings, pressing generate, waiting, and saving the finished file to
   `~/flow-mcp-out`.

No browser extension is involved, and your everyday Chrome is never touched:
the program uses its own separate Chrome profile so your normal browsing,
logins and tabs stay untouched.

### Which assistants it works with

- **Claude**: in Claude Code or the Claude app. This is what it was built and tested with.
- **Codex**: OpenAI's coding assistant. It works the same way, because it speaks the same standard.
  Codex, like most assistants, stops waiting on any single step after a minute, and some steps here take
  longer (making a character, a high-quality download, waiting on a video). So a slow step answers within
  about 45 seconds with a ticket number, carries on in the background, and the assistant collects the
  result with that ticket. It hasn't been tried with Codex yet.
- **Antigravity**: Google's coding app. It uses the same MCP setup and task-ticket flow.
- **Other apps that support MCP**, like Cursor and VS Code, use the same setup.
- **Not ChatGPT in the browser or the ChatGPT app.** Those can only reach tools on the internet, and this
  one has to run on your own computer, because it drives the Chrome window there.

Mac is the tested platform. Windows support is new and hasn't been tried on a real PC yet.

---

## Current Flow models & credits (December 2026)

- **Stills (0 credits)**: **Nano Banana 3** is the default (drawn at 2K, all 14 shapes). **Nano Banana 2.1** (all 14 shapes) and **Nano Banana 2 Lite** (5 classic shapes) are also free when named. **Nano Banana Pro** leaves Flow on 22 December 2026.
- **Video**: **Omni 1.2 Flash** is Flow's default (3–15 seconds: 360p is 1 credit/s up to 10 s then 2 credits/s; 720p is 3 credits/s up to 10 s then 6 credits/s). **Veo 3.1 - Lite** is 10 credits for a fixed 8 seconds. (*Omni 1.1 Flash*, *Veo 3.1 Fast*, and *Veo 3.1 Quality* were retired on 5 December 2026.)
- **Plans**: Any Google account gets **50 free credits a day** (unused credits do not roll over). Paid Google AI plans (**Plus** +200/mo, **Pro** +1,000/mo, **Ultra** +10,000–25,000/mo) add monthly credits and unlock **Extend** and **1080p/4K downloads**.

---

## The toolkit: 35 MCP tools

### Getting set up

| Name | What it does |
|---|---|
| **Session Check** | Are you signed in, which plan, how many credits are left, what's running right now |
| **New Project** (`flow_new_project`) | Creates a new empty Flow project and opens it in the Flow window, free, optionally initializing a local `feature.json` bible (`flow_projects` lists local projects) |
| **Progress Watcher** | Waits and reports as each shot finishes |
| **Queue Control** | Pauses or resumes the persistent generation queue across days/restarts, clears finished items, or sets a session credit budget cap |
| **Cancel** | Drops something that hasn't started yet |
| **Retry Failed** | Re-runs anything that failed, with the same settings and file names |

### Automatic film mode

| Name | What it does |
|---|---|
| **Auto Film** (`flow_auto_film`, `flow_auto_status`) | Fully automatic end-to-end movie maker from a title and one-line premise: writes a 3-act screenplay (via Gemini API key or built-in blueprint), creates Flow cast/locations/poster/keyframes, shoots a 0-credit animatic or budgeted 360p/720p clips, records character-locked voiceover, masters chaptered MP4s, and burns Whisper captions |

### Making things

| Name | What it does |
|---|---|
| **Shot Builder** | The main one. Makes a still (Nano Banana 3 default, free, 14 image shapes) or a video clip (16:9 or 9:16; Omni 1.2 Flash 3–15 s or Veo 3.1 - Lite 8 s) for each scene: opening frame, closing frame, up to three look references, continue-from-last-clip, a camera move, aspect ratio, length and quality. Before spending a single credit it reads the price Flow itself quotes and stops if it's over your limit |
| **Bulk Storyboard** | Hands up to 50 stills to Flow's Agent mode, which draws them all in parallel (free). Reusable character, place, and object references can be attached once (`+`) and assigned per scene, and the finished set comes down together as one ZIP via a Flow collection |
| **Continue a Shot** | Picks up on the real last frame of a clip you already made, so the two play as one unbroken take and you cannot see the join. This is how you follow someone across a cut without them changing |
| **Extend a Shot** | Makes a clip you already have longer, 3 to 10 seconds at a time, carrying straight on from where it ends. Do it again and again for one long continuous shot. It reads Flow's price first (1 credit/s at 360p, 3 credits/s at 720p) and stops if it's over your limit. Google needs a paid AI plan for this one |
| **Restyle Clip** | Takes a clip you already made and changes it: relight it, change the weather, swap a background. Costs about 20 credits, and Flow shows no price beforehand, so this one always asks you first |
| **Camera Move Library** | 39 ready-written camera directions: 360° orbit, crash zoom, pull-back reveal, drone fly-through, seamless loop, match cut, logo resolve, and more |

**One rule worth knowing before you use Continue a Shot.** Flow makes you pick one of two things, and it will not do both:

- **An exact join**: the new clip opens on the real final frame of the old one, so the cut is invisible. The person looks right because they are *already in that frame*. Any character you attach is ignored.
- **A locked character**: the face or avatar you attach is held steady, but the opening frame is only approximately the old one, so there is a small visible jump.

This is a limit in Flow itself, not something we can program around. The exact join is the better choice almost every time, because the frame you are continuing from already has the person in it.

### Your cast

| Name | What it does |
|---|---|
| **Character Maker** | Creates a reusable character from a description (Flow draws the portrait, free) or from a picture you already have. Can carry a personality and a voice |
| **Character Editor** | Changes how an existing character looks without starting over, and saves the new portrait. Keeps the name, voice and personality, so every future scene picks up the new look. Flow draws these pictures wide, so it is always told to keep just one figure; otherwise it fills the frame with copies |
| **Cast List** | Shows who you've got |
| **Character Consistency & Sheets** | Save visual & vocal locks (`flow_character_profile`), draw 0-credit 4-angle turnaround sheets (`flow_character_sheet`), or audit cast/shot consistency (`flow_character_audit`), plus multi-angle Nano Banana 3 camera exploration (`flow_shot_explorer`) |

### Your library

| Name | What it does |
|---|---|
| **Library Browser** | Everything sitting in your Flow project |
| **Free Re-download** | Pulls originals (including a whole Flow collection as one ZIP, or a scene as one stitched film) and 2K stills back onto your computer at no cost. 1080p video upscaling requires a paid Google AI plan and is free up to 10 s, then 1 credit/s |
| **Move to Flow's Trash** | Clears things out of your Flow project. Flow keeps them in its Trash, where you can restore them. Nothing is ever deleted for good, and nothing on your computer is touched |

### Sound and final cut

| Name | What it does |
|---|---|
| **Voiceover Recorder** | Narration for free, at any length. **Kokoro** is the default (28 English voices running locally on your computer, no API key, speed control, 326 MB one-time model download), or **Google AI Studio** text-to-speech (the same voices Flow has, plus a short style note; falls back to Kokoro if the daily limit runs out) |
| **Voice List** | Every narrator available to you |
| **Captions** | Puts the spoken words on screen, the way short-form videos do, on wide or vertical videos. Your computer listens to the video with whisper.cpp, a free speech-to-text program, and times every word itself; nothing is uploaded. Five styles: big capitals where the word being said lights up, a coloured block behind the word being said, words appearing as they're said, classic subtitles, and white words on a dark band. Each can use normal letters, ALL CAPITALS or all lowercase. Works in about 100 languages, including Japanese and Chinese (written without spaces) and Arabic and Hebrew (right to left). Also writes a subtitle file for YouTube |
| **Word Finder** | Listens to any video or audio on your computer and writes down every word with the moment it is said. Free, nothing uploaded. Used to check a voice take said the right words, and to cut it into lines |
| **Talking Presenter** | Builds an explainer from a single talking-presenter clip (like an avatar video), cutting between full frame and a corner circle over B-roll footage while keeping the presenter's voice continuous (local, free) |
| **Film Cutter** | Joins clips into one film using FFmpeg, a free video toolkit: the clips you made, or any video you pick, in the order you choose (automatically chunking large clip counts so long films assemble reliably, with optional MP4 chapter markers). Lays the narration on top, adds a looping music bed with optional automatic ducking under speech, lets you turn the clips' own sound down, removes Flow's corner watermark if requested, and can hold/fade the last frame if the voice runs longer than the footage. A narration can also be placed line by line, so each sentence lands exactly when its title appears |

### Feature-length films

| Name | What it does |
|---|---|
| **Feature Bible** | Creates or updates a persistent multi-act film manifest (`feature.json`) with global visual style, 14-shape Nano Banana 3 keyframes, 2:3 poster, characters (voice, personality, wardrobes), locations, acts, scenes, and shots (including start+end keyframes and native Omni 1.2 Extend long takes), plus runtime and 360p/720p estimates |
| **Feature Dashboard** | Shows progress across poster, locations, start/end keyframes, 360p drafts, 720p finals, 1080p upscales, assembled scenes/acts, master cut, Extend cost-saving tips, and queue state |
| **Feature Shooter** | Automates Flow's latest features for long films: free native Cast creation, 2:3 movie poster, location stills, parallel Flow Agent start/end keyframes (with 1-ZIP Collection download), 360p drafts, 720p finals (with automatic free 1080p ≤10 s and seamless native Extend hops), video-to-video Restyle, and batch 1080p upscaling |
| **Feature Assembler** | Cuts finished shots into scenes, stitches scenes into acts, and masters the complete feature film with title/end cards, optional act intertitles, dip-to-black transitions, loudness leveling, and Act + Scene MP4 chapters |

---

## What we proved works

Every item below was run for real, not assumed:

- Stills, and video generated from text alone
- Animating between an opening and a closing frame you chose
- Look references, from a file on disk, or from one of your own characters
- Continuing one clip from the exact last frame of another
- Downloading at higher quality for free
- The spending guard, the pacing, and the credit readout
- Camera moves
- Joining films with music and narration (audio levels measured to confirm)
- Making a character, and editing one in place
- Restyling an existing clip
- The bulk storyboard: 20 stills in 204 seconds, free

We also hit a **real** Flow failure in the wild: 4 of 20 stills failed while
Google's servers were busy. Flow offers no retry button at all on those, so the
recovery asks Flow's assistant again for just the missing scene numbers, and
only falls back to one-at-a-time as a last resort.

---

## What we made

| Film | What it shows off |
|---|---|
| **The Lamplighter**: 30 seconds, 1080p, narrated | The whole chain end to end: a character, three matching key frames, three 10-second shots that flow into each other, free narration, and a final cut with no frozen ending. 45 credits (under Flow's earlier Omni 1.1 pricing, retired Dec 2026) |
| **Obstacles** | Sticky the stick figure, opening-to-closing-frame animation, three narrator voices compared |
| **NYC Flight** | A 10-second drone shot that begins exactly where an earlier clip ended |
| **Welcome to America** | Earth from space down to the Statue of Liberty, a pin drop, and a text reveal |
| **Desk Take**: 20 seconds, 1080p | You, from your own Flow avatar, talking to camera in two shots. The second one starts on the exact last frame of the first, so it plays as one continuous take. 30 credits (under Flow's earlier Omni 1.1 pricing, retired Dec 2026) |

---

## What you can do with it now

- Generate 30–50 scenes in one sitting
- Keep a character looking identical across every shot
- Animate between two stills you picked yourself
- Carry on from the real last frame of a finished clip, so two clips play as one shot
- Chain shots into one unbroken camera move
- Survive busy-server failures without losing the work that succeeded
- Narrate anything, at any length, for free
- Cut it all together with music and voice
- Add captions in the short-form style, to wide or vertical videos
- Restyle footage you already paid for
- Re-download at higher quality for nothing

**Not covered:** Flow's own clip-stitching (the cut happens on your computer
instead), its "improve prompt" button, and 4K, which your plan blocks.

---

## If a clip is made but no file appears

It happens. The important part: **you have already paid for that clip and it is safe.** It is sitting in your Flow project, and fetching it costs nothing. That is what Free Re-download is for. Ask for it by name and it comes down. Never make the clip again; you would be paying twice for the same thing.

The same goes for a job that seems to vanish while it is running. What Flow is holding is the honest answer: look there before starting anything over.

---

## Where things live

| What | Where |
|---|---|
| The program | `~/flow-mcp` |
| Finished films and stills | `~/flow-mcp-out/<project name>` |
| The private Chrome profile | `~/.flow-mcp/chrome-profile` |
| Sign in to Flow by hand | `npm run login` in the project folder |

Your Google password is never typed by the program; you sign in yourself, once,
and that private Chrome window stays signed in afterwards.
