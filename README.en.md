# EasyTutor · 易生花

<p align="center">
  <a href="./README.md">简体中文</a> | <a href="./README.en.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/KKDestiny/easy-tutor/blob/master/LICENSE">
    <img src="https://img.shields.io/github/license/KKDestiny/easy-tutor" alt="License">
  </a>
  <a href="https://github.com/KKDestiny/easy-tutor/actions/workflows/build.yml">
    <img src="https://github.com/KKDestiny/easy-tutor/actions/workflows/build.yml/badge.svg?branch=master" alt="Build">
  </a>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.5-339933?logo=node.js&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white" alt="Docker">
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-555" alt="Platform">
  <a href="./docs/DEPLOY-Windows.md">
    <img src="https://img.shields.io/badge/docs-deploy-2c5f8a" alt="Deploy docs">
  </a>
</p>

<p align="center">
  <img src="./docs/assets/readme-cover.png" alt="EasyTutor home page" width="960">
</p>

A private, local-first AI tutoring platform for families and schools.

EasyTutor runs on one computer and serves the learning UI through a browser. Textbooks, homework, questions, reading progress, media, and reports stay in a local SQLite database. The only outbound requests are to the AI model providers you configure.

> This is a concise English overview. The [Chinese README](./README.md) contains the full product and deployment documentation.

## Highlights

- **Child-centered workspace**: every child is a first-level entry with semester plans, lesson prep, homework, Q&A, deep research, creative studio, AI teachers, AI experts, learning profile, screen time, messages, audit, and account settings.
- **Local data**: SQLite plus a local `data/` directory. Copy the directory to back up.
- **Family and school modes**: two isolated data spaces with separate roles and permissions.
- **AI teachers by subject and stage**: textbook-grounded tutoring, homework coaching, and parent-configurable teaching preferences.
- **Textbook and media library**: textbook import, reading library, music/video library, and smart import from direct links or Bilibili.
- **Preschool support**: five developmental domains, age-appropriate AI teachers, and a dedicated textbook scope.
- **Usage and audit**: model token usage, screen-time limits, and auditable learning events.

## Quick start

### Docker

```bash
cp .env.example .env
docker compose up -d --build
```

Open `http://localhost:8080`.

### Local development

Requires Node.js >= 22.5.

```bash
# Backend
cd server
npm ci
npm run dev

# Frontend
cd web
npm ci
npm run dev
```

Open `http://localhost:5173`.

## Documentation

- [Chinese README](./README.md)
- [Windows deployment](./docs/DEPLOY-Windows.md)
- [Product proposals and specifications](./docs/proposals/)
- [Contributing](./CONTRIBUTING.md)
- [Security policy](./SECURITY.md)

## License

[AGPL-3.0](./LICENSE)

Third-party copyright and license notices are in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md); the visualization module includes code adapted from DeepTutor under Apache-2.0.
