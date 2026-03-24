# JP Native Content Finder — Architecture & Strategy v1

## 0. TL;DR

- NÃO comece com scraping pesado nem ML
- MVP = pipeline heurístico + dataset incremental
- Diferencial real = **dataset + channel scoring + feedback loop**
- Maior risco: detectar manual vs auto CC de forma confiável
- Melhor formato inicial: **web app + backend simples + extensão depois**

Ações:
- [ ] Implementar pipeline MVP (YouTube search → probe → heuristics → score)
- [ ] Persistir resultados por videoId + channelId
- [ ] Criar channel scoring simples (hit rate)
- [ ] Expor UI simples (lista + filtros)
- [ ] Validar manual vs auto CC empiricamente (crítico)

---

## 1. Challenge de Premissas

### 1.1 “Manual captions são essenciais”
Problema:
- Nem sempre detectável via API
- Muitos vídeos bons usam auto CC aceitável

Ajuste:
- tratar como **sinal probabilístico**, não hard constraint

→ score:
```
manual_prob > auto_prob
```

---

### 1.2 “Buscar via query resolve discovery”
Não resolve.

YouTube search é:
- altamente SEO-driven
- enviesado para massa (music, viral)

Melhor abordagem:
- **channel-first discovery**
- queries só como bootstrap

---

### 1.3 “Captions = learning value”
Errado parcialmente.

Outros sinais mais fortes:
- speech density
- pacing
- clarity
- structure

Captions são só:
```
accessibility signal
```

---

## 2. Arquitetura Recomendada

### 2.1 Estrutura geral

```
[Frontend]
  ├─ Web App (MVP)
  └─ Extension (fase 2)

[Backend]
  ├─ API (Node/Go)
  ├─ Worker (async processing)
  └─ DB (Postgres)

[External]
  ├─ YouTube Data API
  └─ (fallback scraping leve)
```

---

### 2.2 Por que Web-first (não extensão)?

Extensão first tem problemas:
- UX limitado
- dependência da UI do YouTube
- difícil iterar ranking

Web-first permite:
- controlar feed
- testar ranking rapidamente
- criar dataset

Extensão depois:
- só como “overlay + enrichment”

---

## 3. Data Model (crítico)

### 3.1 Video

```
video {
  id
  title
  channel_id
  duration
  published_at

  has_captions
  caption_languages[]
  caption_type: {unknown, auto, manual, mixed}

  speech_density_score
  clarity_score
  pacing_score

  content_type: {vlog, interview, music, etc}
  is_noise: boolean

  score
}
```

---

### 3.2 Channel

```
channel {
  id
  name

  jp_caption_ratio
  manual_caption_ratio

  avg_clarity
  avg_speech_density

  reputation_score
}
```

---

### 3.3 User (fase 2)

```
user_profile {
  preferred_speed
  preferred_content_types
  comprehension_level

  liked_videos[]
  skipped_videos[]
}
```

---

## 4. Data Acquisition

### 4.1 YouTube API — Limitações

API NÃO fornece:
- tipo de caption (manual vs auto)
- qualidade de speech

Só fornece:
- captions exist = boolean

---

### 4.2 Estratégia realista (MVP)

#### Step 1 — Search
```
youtube.search.list
```

#### Step 2 — Video details
```
youtube.videos.list
```

#### Step 3 — Caption probing (hack necessário)

Opções:

### A. yt-dlp (melhor opção prática)
- detecta:
  - subtitles vs automatic captions
- retorna:
  - language
  - type

→ usar via worker

---

### B. scraping player JSON
- parse:
  - `captionTracks`
- identificar:
  - `"kind": "asr"`

---

### Decisão:
```
MVP: yt-dlp
```

---

## 5. Feature Extraction (MVP heurístico)

### 5.1 Detectar idioma

- caption language → direto
- fallback:
  - title + description (regex kana/kanji)

---

### 5.2 Detectar conteúdo ruim

Remover se:

```
title matches:
  - "歌ってみた"
  - "cover"
  - "MV"
  - "BGM"
  - "作業用"
  - "1時間耐久"
```

---

### 5.3 Detectar learner content

Remover se:

```
title contains:
  - "日本語 勉強"
  - "JLPT"
  - "learn japanese"
  - "for beginners"
```

---

### 5.4 Detectar speech density (proxy)

MVP hack:

```
num_subtitle_segments / duration
```

---

### 5.5 Detectar pacing

```
avg chars per subtitle / subtitle duration
```

---

### 5.6 Detectar clareza (proxy fraco)

- penalizar:
  - excesso de "www"
  - emojis
  - slang pesado

---

## 6. Scoring

### 6.1 Score inicial

```
score =
  + 3 * jp_caption_present
  + 2 * manual_caption
  + 2 * speech_density
  + 1.5 * clarity
  + 1 * duration_bonus
  - 3 * noise_flag
```

---

### 6.2 Channel boost

```
score += channel.reputation_score
```

---

## 7. Channel Strategy (moat inicial)

### 7.1 Insight crítico

Melhores resultados vêm de:
```
bons canais ≫ boas queries
```

---

### 7.2 Estratégia

Para cada bom vídeo:
```
→ puxar últimos N vídeos do canal
→ processar todos
→ atualizar channel score
```

---

### 7.3 Resultado

Você constrói:
- grafo de canais confiáveis
- dataset proprietário

---

## 8. UX — MVP

### 8.1 Página principal

Lista:

```
[Score] [JP CC: Manual/Auto] [Tags]
Título
Canal
Duração
```

---

### 8.2 Filtros

- JP captions only
- manual only (experimental)
- min duration
- exclude music

---

### 8.3 Não fazer ainda

- player custom
- anki export
- alignment

---

## 9. Extension (fase 2)

### Features:

- badge:
  - JP CC (manual/auto)
- hide:
  - vídeos lixo
- highlight:
  - vídeos bons

---

## 10. Scaling Strategy

### 10.1 Cache agressivo

```
videoId → analyzed once
```

---

### 10.2 Enriquecimento incremental

Pipeline:

```
new video → basic data
→ async enrich (captions, scores)
```

---

### 10.3 Prioridade

Processar primeiro:
- vídeos com alta chance (ranking inicial)

---

## 11. Riscos

### 11.1 Detectar manual vs auto
- instável
- dependente de hacks

Mitigação:
- tratar como probabilidade

---

### 11.2 Speech clarity é difícil
- proxies são ruins

Mitigação:
- feedback humano depois

---

### 11.3 API limits
- quotas YouTube

Mitigação:
- caching + batching

---

## 12. Evolução (pós-MVP)

### 12.1 Embeddings

- embedding de:
  - transcript
  - title

→ cluster:
- vlog
- storytelling
- etc

---

### 12.2 Personalização

- bandit / ranking adaptativo

---

### 12.3 Dataset moat

Você vai ter:
- labels implícitos
- histórico de qualidade

---

## 13. Decisões claras

- Web-first
- yt-dlp para captions
- heurística antes de ML
- channel-first discovery
- dataset como moat

---

## TL;DR (expandido)

Você não está construindo um buscador.

Você está construindo:

> um sistema de **curadoria automatizada com memória**

O sucesso depende de:

1. **pipeline simples mas consistente**
2. **persistência de dados**
3. **channel scoring**
4. **feedback loop (futuro)**

Se fizer isso:
- qualidade sobe exponencialmente com o tempo
- queries se tornam secundárias