# JP Native Content Finder — POC de Viabilidade (Kill-or-Prove)

## 0. TL;DR

Objetivo: provar que o projeto NÃO é inviável.

Foco:
- detectar captions corretamente
- diferenciar manual vs auto (mesmo que imperfeito)
- filtrar conteúdo ruim com heurística
- obter ganho real de signal vs YouTube

Se qualquer um desses falhar → projeto inviável.

Ações:
- [ ] Testar caption extraction em ~100 vídeos
- [ ] Medir precisão manual vs auto (mesmo que proxy)
- [ ] Validar heurísticas de filtering
- [ ] Comparar contra baseline (YouTube search puro)
- [ ] Medir: % de vídeos “bons” no top 10

---

## 1. Filosofia da POC

Isso NÃO é MVP.

Não queremos:
- arquitetura limpa
- escala
- UX bonita

Queremos:
- scripts feios
- dados reais
- respostas binárias: funciona ou não

---

## 2. Failure Modes (Kill Criteria)

### F1 — Não conseguir detectar captions corretamente

Se:
- não conseguimos extrair caption tracks de forma confiável
→ projeto morre

---

### F2 — Não conseguir diferenciar auto vs manual (nem heurística)

Se:
- não conseguimos nem um proxy útil
→ ranking perde muito valor

---

### F3 — Não conseguir filtrar conteúdo lixo

Se:
- music / filler domina resultados
→ produto vira inútil

---

### F4 — Heurísticas não melhoram signal

Se:
- top resultados ≈ YouTube normal
→ não há vantagem competitiva

---

### F5 — Speech density proxies não funcionam

Se:
- não conseguimos distinguir:
  - vlog vs música
  - fala vs silêncio
→ ranking quebra

---

## 3. Escopo da POC

### Dataset pequeno mas real

- 50–150 vídeos
- queries variadas:
  - “vlog 日本”
  - “海外生活 日本人”
  - “一日 密着”
  - etc

---

## 4. Pipeline da POC (Script único)

### Step 1 — Search

Input:
```
queries = [...]
top_k = 30
```

---

### Step 2 — Coleta básica

Para cada vídeo:
- id
- title
- channel
- duration

---

### Step 3 — Caption Probe (CRÍTICO)

Usar:

```
yt-dlp --list-subs
```

Extrair:
- languages disponíveis
- se é:
  - subtitles
  - automatic captions

Output esperado:

```
{
  has_jp: true/false,
  has_manual_jp: true/false,
  has_auto_jp: true/false
}
```

---

### Step 4 — Sample de captions

Baixar:

```
yt-dlp --write-subs --sub-lang ja
```

Parsear:
- número de linhas
- comprimento médio
- timestamps

---

### Step 5 — Feature extraction

Calcular:

#### 5.1 Speech density
```
lines / duration
```

#### 5.2 Avg chars per line
```
total_chars / lines
```

#### 5.3 Tempo médio por linha
```
duration / lines
```

---

### Step 6 — Heuristics

#### Noise filter

Remover se:
```
title contains:
- MV
- 歌
- cover
- 作業用
```

---

#### Learner filter

Remover se:
```
title contains:
- 勉強
- JLPT
- learn japanese
```

---

### Step 7 — Score simples

```
score =
  + 3 if has_jp
  + 2 if manual_jp
  + 1.5 * speech_density
  - 3 if noise
```

---

## 5. Avaliação (parte MAIS importante)

### 5.1 Avaliação manual (obrigatória)

Para top 10 resultados:

Classificar:

```
GOOD:
- fala clara
- conteúdo útil

MID:
- ok mas ruim pra aprendizado

BAD:
- música / inútil / sem fala
```

---

### 5.2 Métrica chave

```
precision@10 = % GOOD
```

---

### 5.3 Baseline

Comparar com:

```
YouTube search puro
```

---

## 6. Experimentos obrigatórios

### E1 — Caption detection reliability

Testar:
- % de vídeos onde:
  - detectamos corretamente JP captions

---

### E2 — Manual vs auto

Ver:
- diferença real de qualidade?

Talvez:
→ auto já seja suficiente

---

### E3 — Speech density funciona?

Comparar:

| tipo       | density |
|------------|--------|
| vlog       | ?      |
| música     | ?      |

Se não separa → problema sério

---

### E4 — Filtering funciona?

Antes vs depois:

```
% lixo removido
```

---

## 7. Resultados esperados

### Viável se:

- conseguimos detectar captions em >80%
- heurísticas aumentam precision@10 significativamente
- conseguimos remover maioria de música/lixo

---

### Inviável se:

- caption detection inconsistente
- manual vs auto indistinguível
- ranking ≈ YouTube

---

## 8. Output esperado da POC

Gerar:

### Tabela

```
video_id | title | has_jp | manual | density | score | label(G/M/B)
```

---

### Relatório curto

- o que funcionou
- o que falhou
- próximos ajustes

---

## 9. Decisão pós-POC

### Se positivo:

→ construir MVP com confiança

### Se negativo:

→ pivot:
- foco em channel curation manual
- ou usar datasets externos

---

## TL;DR (decisão mental)

Você não quer provar que funciona.

Você quer provar que:

> **não está condenado desde o começo**

Se sobreviver a essa POC,
vale investir.