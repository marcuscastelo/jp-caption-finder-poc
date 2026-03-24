# Seed Prompt — JP Native Content Finder (YouTube CC Intelligence)

## Context

I am building a tool to **discover high-quality Japanese native content on YouTube with reliable Japanese subtitles (CC)**.

This is NOT a generic “find videos with captions” problem.

This is a **high-precision filtering and ranking problem** focused on:

- real spoken Japanese (not learner-targeted content)
- usable subtitles (preferably manual, not auto-generated)
- content that is good for **fluency, parsing, and real-world exposure**

The tool may become:
- a **browser extension**
- a **web platform**
- or both, sharing a backend

I want to explore architecture, features, ranking systems, and product direction deeply.

---

## Core Problem

Current discovery via YouTube is fundamentally broken for this use case.

### Pain points:

1. **No reliable filter for manual vs auto-generated captions**
   - YouTube only exposes “CC exists”
   - auto-generated (ASR) ≠ high-quality learning input

2. **Search queries fail**
   - “字幕” returns:
     - English learning content
     - music videos with lyrics
     - silent videos with text overlays
   - NOT actual spoken Japanese with usable CC

3. **No signal for “good speaking quality”**
   - I want:
     - clear speech
     - structured thought
     - natural but understandable pacing
   - YouTube does not expose this

4. **No differentiation between content types**
   - I want:
     - vlogs
     - cultural commentary
     - personal storytelling
   - I do NOT want:
     - gaming
     - reactions
     - chaotic entertainment

5. **Discovery is stateless**
   - YouTube does not “learn” that a channel consistently has:
     - JP audio
     - JP captions
     - good speaking clarity

6. **High noise, low signal**
   - finding 1 good video can require checking 10–30 manually

---

## What I Actually Want

I want a system that finds:

> **Native Japanese spoken content with usable Japanese subtitles, ranked by learning value**

More concretely:

### Hard constraints
- Japanese audio
- Japanese captions available
- exclude low-speech / music / filler content

### Strong preferences
- manual subtitles > auto-generated
- clear speech > mumbled / chaotic
- structured explanation > random chatter
- mid-speed natural speech (not artificially slow)

### Content types (target)
- vlogs (especially lifestyle / abroad / culture)
- personal narratives
- cultural comparisons (JP vs other countries)
- “thinking out loud” content
- interviews

---

## Product Vision (Ambitious End State)

Think of this as:

> **“Cursor for YouTube Japanese Input”**

or

> **“Spotify Discover Weekly for Japanese immersion content”**

### Long-term capabilities:

1. **Content Intelligence Layer**
   - detect:
     - language of audio
     - caption language
     - caption type (ASR vs manual)
     - speech density
     - speaking clarity
     - pacing

2. **Channel Reputation System**
   - channels get scored based on:
     - % of videos with JP captions
     - % manual vs auto
     - speech clarity consistency
     - historical user engagement

3. **Personalization**
   - adapt to user:
     - comprehension level
     - preferred speed
     - preferred content type
   - e.g.:
     - “semi-natural input like LocoYun”
     - “hard mode parsing content”

4. **Search + Ranking Engine**
   - not just keyword search
   - semantic + behavioral ranking
   - filters like:
     - “JP manual CC only”
     - “no learner content”
     - “high clarity speakers”

5. **Browser Extension UX**
   - annotate YouTube UI:
     - badge: JP CC (manual / auto)
     - speech quality score
     - content type tag
   - hide low-value results

6. **Dataset / Knowledge Layer**
   - persistent store of:
     - analyzed videos
     - caption metadata
     - channel stats
   - becomes a moat over time

7. **Advanced Features**
   - auto-generate transcript if missing
   - align audio ↔ subtitle ↔ chunks
   - export to Anki
   - highlight “high-ROI sentences”

---

## Key Insight

The system should NOT optimize for:

> “videos with captions”

It should optimize for:

> **“videos that produce high-value immersion and parsing gains”**

Captions are just one signal.

---

## MVP Scope (Strict but Effective)

### Goal
Validate that we can reliably surface:

> **Japanese videos with usable JP captions and low noise**

### Input
- user query (optional)
- filters:
  - min duration
  - exclude shorts
  - require captions

### Pipeline

1. **Search Phase**
   - query YouTube
   - filter:
     - video
     - captions = true

2. **Candidate Collection**
   - take top N (e.g. 50–100)

3. **Video Probe**
   For each video:
   - detect:
     - caption tracks available
     - language of captions
     - caption type (ASR vs standard if possible)
     - basic metadata:
       - duration
       - category
       - title patterns

4. **Heuristic Filtering**
   Remove:
   - music videos
   - shorts
   - low speech density
   - obvious learner content

5. **Scoring**
   Score based on:
   - JP captions present
   - manual > auto
   - duration
   - title patterns (vlog / 体験 / 生活 / etc)
   - channel prior hits (if cached)

6. **Output**
   Return ranked list:
   - title
   - channel
   - JP CC: yes/no
   - type: manual / auto
   - score
   - tags (vlog, culture, etc)

---

## Architecture Discussion Goals

I want you (LLM) to help me think through:

### 1. System design
- extension vs web vs hybrid
- shared backend?
- data persistence strategy

### 2. Data acquisition
- YouTube API vs scraping vs hybrid
- how to detect caption type reliably
- how to detect language

### 3. Ranking system
- initial heuristics
- evolution into ML / embeddings
- feedback loops

### 4. UX design
- extension overlays
- discovery flows
- search vs feed

### 5. Scaling strategy
- caching
- channel-level indexing
- incremental enrichment

### 6. Moat building
- dataset accumulation
- personalization
- user feedback signals

---

## Constraints

- Must work incrementally (MVP first)
- Must tolerate imperfect data from YouTube
- Should prioritize **signal over completeness**
- Should avoid overengineering early

---

## What I Want From You

1. Challenge assumptions
2. Propose better architectures if applicable
3. Suggest concrete implementation strategies
4. Identify risks and blind spots
5. Expand the vision where valuable
6. Help refine MVP vs long-term separation

---

## TL;DR

Build a system that:

- finds **Japanese native content**
- with **Japanese captions (prefer manual)**
- filters out noise (music, learner content, low speech)
- ranks by **learning value, not just availability**

Start with an MVP pipeline, but design toward:

> **a content intelligence layer for Japanese immersion**