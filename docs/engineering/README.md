# ATHEER Engineering Documentation

**Approved baseline:** v1.0.0  
**Owner approval recorded:** 2026-12-06  
**Repository:** `AleksandrSuleiman/AtheerByGoogleStudio`  
**Baseline commit:** `97d4b4f89c2b5196bc89e164d2ecb804c93c1640`

## Purpose

This directory introduces the owner-approved ATHEER Trading Pro engineering documentation baseline as a versioned, auditable documentation release. It is deliberately isolated from application source code.

This pull request is documentation-only. It does not replace, refactor, delete, or claim to implement any production code. The repository's verified implementation remains the source of truth for what the application currently does; this baseline defines the approved target architecture, contracts, requirements, and implementation roadmap.

## Release contents

The archive contains:

- Master Engineering Charter and Master Engineering Specification.
- Product Requirements Document (PRD) and System Requirements Specification (SRS).
- System architecture, logical boundaries, component and data flows.
- Intelligence-agent hierarchy, agent contracts, and reusable skills library.
- Trading strategy families and strategy qualification lifecycle.
- Market-data and instrument contracts.
- Trade-decision and centralized risk contracts.
- Execution, Order Management System (OMS), and Capital.com adapter contracts.
- Position management, performance measurement, and controlled learning.
- Persistence, data governance, security, operations, observability, and deployment.
- Testing, verification, acceptance criteria, roadmap, and traceability/defect register.
- Google AI Studio master implementation prompt.
- Six Architecture Decision Records (ADRs).
- Reference TypeScript contracts and JSON Schemas.
- Open decisions, assumptions, and SHA-256 manifest.

The package root after extraction is `ATHEER_Engineering_Documentation_v1.0.0/`.

## Restore the complete package

The XZ archive is stored as ordered Git blobs under `releases/v1.0.0/archive/` fragments to keep each repository object within a conservative transfer size. These are archive fragments, not independent documents.

Run from the repository root:

```bash
cat docs/engineering/releases/v1.0.0/archive/ATHEER_Engineering_Documentation_v1.0.0.tar.xz.part-* \
  > /tmp/ATHEER_Engineering_Documentation_v1.0.0.tar.xz

echo "8649fc5e930358d864bc027f360bf9d0c042e738d58d198f7864044d0800ebf2  /tmp/ATHEER_Engineering_Documentation_v1.0.0.tar.xz" \
  | sha256sum --check

mkdir -p docs/engineering/releases/v1.0.0/package
tar -xJf /tmp/ATHEER_Engineering_Documentation_v1.0.0.tar.xz \
  -C docs/engineering/releases/v1.0.0/package
```

The expected SHA-256 is:

`8649fc5e930358d864bc027f360bf9d0c042e738d58d198f7864044d0800ebf2`

Do not extract the archive unless the checksum verification succeeds.

## Governing interpretation

1. This is the active owner-approved Web-Based ATHEER target baseline for the scope of this release.
2. Owner direction excludes an additional ATHEER platform-level trade-authorization agreement, per-order approval, approval queue, authorization token, or equivalent internal approval gate. Normal application login, Capital.com authentication/account permissions, deterministic risk and technical checks, broker rules, security, and emergency controls remain required.
3. Prior native macOS architecture material and historical platform-authorization requirements are retained as historical records only where they conflict with this approved Web-Based baseline. This release does not delete or rewrite those records.
4. AI agents and models provide analysis and structured proposals; deterministic application services own arithmetic, sizing, risk evaluation, order validation, and broker-side execution state.
5. Strategy qualification evidence and owner-controlled runtime activation remain distinct.
6. Capital.com endpoint capabilities, current Gemini model identifiers, data-provider licences, hosting targets, and quantitative qualification thresholds must be verified against authoritative current sources before implementation decisions rely on them.

## Engineering governance

- Preserve the current application and evolve it incrementally: **Build once. Develop continuously.**
- Make implementation changes in small, reviewable, test-backed increments.
- Record architecture changes as ADRs and maintain requirement-to-test traceability.
- Never present a target specification as proof of an implemented or production-ready feature.
- Any code change must have explicit scope, tests, review evidence, and a separate implementation commit or pull request.

