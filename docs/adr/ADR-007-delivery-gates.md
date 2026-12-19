# ADR-007: Gate V1 trước AI; diff viewer react-diff-view

**Status:** Accepted · 2026-12-19 (quyết định D3, D6)

## Context

Roadmap gốc đặt Risk + AI (Sprint 6) trước benchmark/pilot (Sprint 7), trái nguyên tắc "graph sai thì AI sai theo".

## Decision

- **Gate V1:** sau Phase 4, pilot V1 (không AI) trên 20–30 PR thật. Chỉ bắt đầu V2 khi đạt ngưỡng §5.3 của plan (impact recall ≥ 90%, precision ≥ 75%, 100% finding có evidence, 0 crash).
- Benchmark chạy trong CI từ Phase 1 (P1.1), không đợi cuối dự án.
- **Diff viewer V1:** `react-diff-view` (nhẹ). Monaco chỉ khi cần editor thật.

## Consequences

V2 có thể bị lùi nếu V1 chưa đạt — chấp nhận, vì đó chính là mục đích của gate. Case thất bại trong pilot được thêm vào benchmark.
