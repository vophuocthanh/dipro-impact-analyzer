"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Step = { tab: string; target: string; title: string; body: string };

/** Walks the reader through the tabs in review order; each step spotlights one `[data-tour]` element. */
export const STEPS: Step[] = [
  {
    tab: "",
    target: "title",
    title: "Một lần phân tích",
    body: "Bên trái là nhánh gốc, bên phải là nhánh thay đổi. Tool so sánh hai nhánh giống diff của một pull request.",
  },
  {
    tab: "",
    target: "chips",
    title: "Trạng thái, commit, thời gian",
    body: "Hai mã commit là đúng thời điểm phân tích. Nhánh có thêm commit thì chạy phân tích mới ở trang dự án.",
  },
  {
    tab: "",
    target: "tabs",
    title: "Đọc theo thứ tự các tab",
    body: "Từ trái sang phải là thứ tự review: bức tranh chung, ảnh hưởng tới đâu, chỗ cần soi kỹ, code, rồi đồ thị và AI. Số cạnh tab là số mục.",
  },
  {
    tab: "",
    target: "spread",
    title: "Tổng quan trong một hàng",
    body: "Bao nhiêu file và symbol đã đổi, bao nhiêu chỗ bị ảnh hưởng, bao nhiêu route và test liên quan.",
  },
  {
    tab: "/impacts",
    target: "page",
    title: "Ảnh hưởng",
    body: "Mỗi dòng là một chỗ đang dùng code đã sửa. Mở ra để xem chuỗi phụ thuộc và dòng code chứng minh (file:line). Độ tin cậy là tool chắc tới đâu, không phải mức nghiêm trọng.",
  },
  {
    tab: "/risks",
    target: "page",
    title: "Rủi ro",
    body: "Xếp theo điểm ưu tiên review, cộng từ các luật cố định. Xem mục điểm cao trước. Điểm này không phải xác suất có bug.",
  },
  {
    tab: "/diff",
    target: "page",
    title: "Diff",
    body: "Code đã sửa theo từng file. Chọn file ở danh sách bên trái, hoặc gõ để tìm.",
  },
  {
    tab: "/graph",
    target: "graph",
    title: "Đồ thị phụ thuộc",
    body: "Ô vàng là đã sửa, viền đỏ là bị ảnh hưởng, chấm đỏ chạy theo hướng ảnh hưởng lan. Bấm một ô để đưa vào giữa, kéo ô để sắp lại, bấm một đường để làm nổi nó.",
  },
  {
    tab: "/insights",
    target: "page",
    title: "AI & kế hoạch test",
    body: "Kế hoạch test và checklist review. Phần do AI viết được đánh dấu riêng; hãy kiểm tra lại trước khi dùng.",
  },
];

const SEEN = "dipro-tour-seen";
const CARD_W = 340;
const GAP = 12;

type Rect = { top: number; left: number; width: number; height: number };
const same = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);

export function Tour({ base }: { base: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [step, setStep] = useState<number | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const s = step === null ? null : STEPS[step]!;

  // Starts once by itself, the first time someone opens a finished analysis.
  useEffect(() => {
    if (!localStorage.getItem(SEEN)) setStep(0);
  }, []);

  const close = () => {
    localStorage.setItem(SEEN, "1");
    setStep(null);
  };
  const go = (i: number) => (i < 0 ? undefined : i >= STEPS.length ? close() : setStep(i));

  // Opens the step's tab, then follows its element (it may render late, scroll or resize).
  useEffect(() => {
    if (!s) return;
    const href = base + s.tab;
    if (pathname !== href) router.push(href);
    let frame = 0;
    let scrolled = false;
    const tick = () => {
      const el = document.querySelector(`[data-tour="${s.target}"]`);
      const r = el?.getBoundingClientRect();
      if (el && r && !scrolled) {
        scrolled = true;
        el.scrollIntoView({ block: r.height > innerHeight * 0.6 ? "start" : "center" });
      }
      const next = r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
      setRect((old) => (same(old, next) ? old : next));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [s, base, pathname, router]);

  useLayoutEffect(() => {
    if (step !== null) card.current?.focus();
  }, [step]);

  if (!s || step === null)
    return (
      <button type="button" className="btn-quiet ml-auto shrink-0" onClick={() => setStep(0)}>
        Hướng dẫn
      </button>
    );

  const pad = 6;
  const h = card.current?.offsetHeight ?? 200;
  const w = Math.min(CARD_W, innerWidth - 32);
  // Below the element if it fits, else above, else pinned to the bottom of the screen.
  const top = !rect
    ? innerHeight / 2 - h / 2
    : rect.top + rect.height + pad + GAP + h < innerHeight
      ? rect.top + rect.height + pad + GAP
      : rect.top - pad - GAP - h > 0
        ? rect.top - pad - GAP - h
        : innerHeight - h - 16;
  const left = !rect ? innerWidth / 2 - w / 2 : Math.min(Math.max(rect.left, 16), innerWidth - w - 16);

  return (
    <>
      <button type="button" className="btn-quiet ml-auto shrink-0" disabled>
        Hướng dẫn
      </button>
      {/* In <body>: the sticky tab bar's backdrop blur would trap position: fixed. */}
      {createPortal(
        <>
          {/* Blocks clicks behind the tour; the hole is drawn by the spotlight's shadow. */}
          <div className="fixed inset-0 z-50" aria-hidden onClick={(e) => e.stopPropagation()} />
          {rect ? (
            <div
              aria-hidden
              className="pointer-events-none fixed z-50 rounded-xl border-2 border-marker shadow-[0_0_0_9999px_rgb(36_33_28/0.5)] transition-all duration-200 motion-reduce:transition-none"
              style={{
                top: rect.top - pad,
                left: rect.left - pad,
                width: rect.width + pad * 2,
                height: Math.min(rect.height + pad * 2, innerHeight),
              }}
            />
          ) : (
            <div aria-hidden className="fixed inset-0 z-50 bg-ink/50" />
          )}
          <div
            ref={card}
            role="dialog"
            aria-labelledby="tour-title"
            aria-describedby="tour-body"
            tabIndex={-1}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              if (e.key === "ArrowRight") go(step + 1);
              if (e.key === "ArrowLeft") go(step - 1);
            }}
            className="raised fixed z-50 rounded-2xl bg-sheet p-4 outline-none"
            style={{ top, left, width: w }}
          >
            <p className="font-mono text-[12px] text-muted">
              Bước {step + 1}/{STEPS.length}
            </p>
            <h2 id="tour-title" className="mt-1 text-base font-bold">
              {s.title}
            </h2>
            <p id="tour-body" className="mt-1.5 text-sm leading-relaxed">
              {s.body}
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                className="text-[13px] text-muted underline-offset-2 hover:underline"
                onClick={close}
              >
                Bỏ qua
              </button>
              <span className="ml-auto" />
              {step > 0 && (
                <button type="button" className="btn-quiet" onClick={() => go(step - 1)}>
                  Trước
                </button>
              )}
              <button type="button" className="btn" onClick={() => go(step + 1)}>
                {step === STEPS.length - 1 ? "Xong" : "Tiếp"}
              </button>
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}
