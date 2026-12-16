#!/usr/bin/env python3
"""X 射线源的历史积分：逐档累加动画（一帧 = 一档壳层）。

物理：自旋温度要的是"过去各时刻、各半径上发出的 X 射线有多少进到这个格点"。代码把它写成一列
壳层：第 k 档的半径 R_k 就是观测格点到该档源区的共动距离，共动距离唯一决定红移 z''_k，所以半径
同时是回溯距离与历史时刻。逐档取该红移的晕盒子做环形平均（球壳窗），再按 Δt_k·(1+z''_k)^{-α}
加权求和。这个动画就是把这场求和一档一档摊开：每加一档，等于把更远、更早的一段历史折进场里。

四格分工：

  ① 左上  本档的环形平均源 ε̄_X,k（切片，固定色标）
          R_k 还没出盒时画一个半径 R_k 的虚线圆；出盒后只剩周期像（盒均值）
  ② 右上  权重归一的累加场 Σw_jε_j / Σw_j（固定色标，锚在第 0 档量程上）
          逐帧读两件事：结构被抹平（相对起伏 567% → 5.7%）、平均源位在收
  ③ 左下  逐档账本：柱 = 本档占全量多少；两条累积曲线（蓝 = 全盒平均、红 = 最亮格点）
          两条曲线随帧推进分叉：最亮格点第 0 档就吃 60%，全盒平均要到第 17 档才过半
  ④ 右下  回溯标尺：对数半径轴上走出 R_k，标出模拟盒边长与"盒内/盒外"分界，
          旁边写 z''_k、Δz''_k、Δt_k、(1+z''_k)^{-α}、本档权重占比

② 为什么画"权重归一的累加"而不是部分和：按全盒平均口径的累积占比，k=0 只有 0.4%、k=8 才 4.7%、
k=12 15.9%、k=16 49.8%，部分和的大小在头十几帧比末帧小两个数量级。逐帧自适应色标会骗人，
固定色标又会黑掉十几帧；所以 ② 画归一化后的形态（末帧等于最终场），绝对量交给 ③ 的累积曲线。

不含吸收：逐档的 e^{-τ} 在自旋温度里按 [格点电离分数][档位] 查表，本动画只演源项的累加。

数据与权重取自公共层 docs/notes/physics-chain/figures/_xray_history_data.py，与静态六格图
gen_xray_history_convolution.py 共用同一份 /tmp 缓存（HII_DIM=DIM=64、BOX_LEN=100 Mpc、
N_STEP_TS=20、R_MAX_TS=500 Mpc、CHMF-SAMPLER、z=8）。

用法：
    python3 xray_history_integral.py                 # 读缓存出 gif（约 1 分钟）
    python3 xray_history_integral.py --rebuild       # 重算数据再出图（几分钟）
    python3 xray_history_integral.py --fps 3 --png   # 调速度，另存末帧 PNG
    python3 xray_history_integral.py --show          # 交互预览（不落盘）

产物：xray_history_integral.gif（默认落在脚本旁）。
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import sys
from pathlib import Path

import matplotlib
import numpy as np

matplotlib.use("Agg")

import matplotlib.pyplot as plt  # noqa: E402
from matplotlib import font_manager as fm  # noqa: E402
from matplotlib.animation import FuncAnimation, PillowWriter  # noqa: E402
from matplotlib.colors import LogNorm  # noqa: E402
from matplotlib.patches import Circle  # noqa: E402

HERE = Path(__file__).resolve().parent
DATA_MODULE = (HERE.parent / "docs" / "notes" / "physics-chain" / "figures"
               / "_xray_history_data.py")


def _load_data_layer():
    """按路径加载公共数据层（静态六格图与动画共用同一份缓存与权重）。"""
    spec = importlib.util.spec_from_file_location("_xray_history_data", DATA_MODULE)
    mod = importlib.util.module_from_spec(spec)
    sys.modules["_xray_history_data"] = mod
    spec.loader.exec_module(mod)
    return mod


_data = _load_data_layer()


def _pick_cjk_font() -> str | None:
    want = ["Noto Sans CJK SC", "Noto Sans CJK JP", "Source Han Sans SC", "Source Han Sans",
            "WenQuanYi Zen Hei", "WenQuanYi Micro Hei", "Microsoft YaHei", "SimHei",
            "PingFang SC", "Heiti SC", "Droid Sans Fallback", "AR PL UMing CN"]
    have = {f.name for f in fm.fontManager.ttflist}
    return next((n for n in want if n in have), None)


CJK = _pick_cjk_font()
if CJK:
    plt.rcParams["font.sans-serif"] = [CJK, "DejaVu Sans"]
    plt.rcParams["axes.unicode_minus"] = False


def L(en: str, zh: str) -> str:
    return zh if CJK else en


def main() -> None:
    ap = argparse.ArgumentParser(description="逐档累加动画：X 射线源的历史积分。")
    ap.add_argument("--out", default=os.path.join(HERE, "xray_history_integral.gif"))
    ap.add_argument("--fps", type=float, default=2.0)
    ap.add_argument("--hold", type=int, default=3, help="末帧停留的帧数")
    ap.add_argument("--rebuild", action="store_true", help="重算数据（否则读 /tmp 缓存）")
    ap.add_argument("--show", action="store_true", help="交互预览（不落盘）")
    ap.add_argument("--png", action="store_true", help="额外保存末帧 PNG")
    args = ap.parse_args()

    d = _data.load_data(args.rebuild)
    m = _data.analyse(d)

    filt, w = d["filt"], m["w"]
    r_out, z_avg, dz, dtdz = d["r_outer"], d["z_avg"], d["dz"], d["dtdz"]
    spec = float(d["spec_index"])
    n = int(filt.shape[0])
    dim = int(d["hii_dim"])
    box_len = float(d["box_len"])
    cell = box_len / dim
    i0, j0, k0 = m["i0"], m["j0"], m["k0"]

    sb, sc = m["sb"], m["sc"]                     # 每档占比：全盒平均口径 / 最亮格点口径
    csb, csc = np.cumsum(sb), np.cumsum(sc)       # 两条累积曲线
    wsh, wcum = w / w.sum(), np.cumsum(w) / w.sum()

    flat = filt.reshape(n, -1)
    run = np.empty_like(filt)                     # ② 的逐帧量：权重归一的累加
    for k in range(n):
        run[k] = (w[:k + 1] @ flat[:k + 1]).reshape(dim, dim, dim) / w[:k + 1].sum()

    # 固定色标：① 锚在全 20 档的正值分位上，② 锚在第 0 档（= 未滤波的原始源场）量程上
    pos, pos0 = filt[filt > 0], filt[0][filt[0] > 0]
    norm1 = LogNorm(vmin=float(np.percentile(pos, 1.0)), vmax=float(np.percentile(pos, 99.7)))
    norm2 = LogNorm(vmin=float(np.percentile(pos0, 1.0)), vmax=float(np.percentile(pos0, 99.7)))

    fig = plt.figure(figsize=(12.8, 9.6), dpi=100)
    gs = fig.add_gridspec(2, 2, hspace=0.30, wspace=0.30, left=0.075, right=0.94,
                          top=0.87, bottom=0.19, height_ratios=[1.95, 1])
    top = gs[0, :].subgridspec(1, 4, width_ratios=[1, 0.055, 1, 0.055], wspace=0.10)
    ext = (-0.5, dim - 0.5, -0.5, dim - 0.5)

    # ---- ① 本档的环形平均源 ----
    ax1 = fig.add_subplot(top[0, 0])
    ax1.set_anchor("C")
    im1 = ax1.imshow(np.ma.masked_less_equal(filt[0][i0], 0.0), origin="lower",
                     cmap="magma", norm=norm1, extent=ext)
    ring = Circle((j0, k0), 1.0, fill=False, ec="#31d2c8", lw=1.2, ls="--")
    ax1.add_patch(ring)
    ax1.plot(j0, k0, "c+", ms=9, mew=1.4)
    ax1.set_xlabel(L("y cell index", "y 格点下标"))
    ax1.set_ylabel(L("z cell index", "z 格点下标"))
    ax1.grid(False)
    cb1 = fig.colorbar(im1, cax=fig.add_subplot(top[0, 1]),
                       label=L(r"$\bar\varepsilon_{X,k}$ (10$^{38}$ erg s$^{-1}$/cell)",
                               "ε̄$_{X,k}$（10$^{38}$ erg s$^{-1}$/体元）"))
    cb1.ax.set_aspect("auto")          # 否则色标按 20:1 撑高，越出行高
    cb1.ax.tick_params(labelsize=8)
    note1 = ax1.text(0.985, 0.035, "", transform=ax1.transAxes, ha="right", va="bottom",
                     fontsize=8, color="#333",
                     bbox=dict(fc="white", ec="none", alpha=0.8, pad=1.4))

    # ---- ② 权重归一的累加 ----
    ax2 = fig.add_subplot(top[0, 2])
    ax2.set_anchor("C")
    im2 = ax2.imshow(np.ma.masked_less_equal(run[0][i0], 0.0), origin="lower",
                     cmap="magma", norm=norm2, extent=ext)
    ax2.plot(j0, k0, "c+", ms=9, mew=1.4)
    ax2.set_xlabel(L("y cell index", "y 格点下标"))
    ax2.tick_params(labelleft=False)   # 与 ① 共用同一套格点坐标，不重复标注 y
    ax2.grid(False)
    cb2 = fig.colorbar(im2, cax=fig.add_subplot(top[0, 3]),
                       label=L(r"$\sum_{j\leq k} w_j \bar\varepsilon_j / \sum_{j\leq k} w_j$"
                               "  (10$^{38}$ erg s$^{-1}$/cell)",
                               "Σw$_j$ε̄$_j$/Σw$_j$（10$^{38}$ erg s$^{-1}$/体元）"))
    cb2.ax.set_aspect("auto")
    cb2.ax.tick_params(labelsize=8)
    note2 = ax2.text(0.985, 0.035, "", transform=ax2.transAxes, ha="right", va="bottom",
                     fontsize=8, color="#333",
                     bbox=dict(fc="white", ec="none", alpha=0.8, pad=1.4))

    # ---- ③ 逐档账本 ----
    ax3 = fig.add_subplot(gs[1, 0])
    kx = np.arange(n)
    bars = ax3.bar(kx, 100 * sb, width=0.8, color="#1f6fb4", alpha=0.9)
    ax3.plot(kx, 100 * wsh, "o--", color="#999", ms=3.0, lw=1.1,
             label=L("pure weight Δt·(1+z'')^-a", "纯权重 Δt$_k$·(1+z''$_k$)$^{-α}$"))
    ln_sb = ax3.plot(kx, 100 * csb, "-", color="#1f6fb4", lw=1.8,
                     label=L("box mean, cumulative", "全盒平均：累积"))[0]
    ln_sc = ax3.plot(kx, 100 * csc, "-", color="#d1462f", lw=1.8,
                     label=L("brightest cell, cumulative", "最亮格点：累积"))[0]
    ax3.axhline(50, color="#bbb", lw=0.8)
    ax3.set_xticks([0, 5, 10, 15, 19])
    ax3.set_xticklabels([f"{k}\n{z_avg[k]:.2f}" for k in (0, 5, 10, 15, 19)])
    ax3.set_xlabel(L("shell index k (its z'' on the second row)",
                     "壳层档位 k（下行为该档 z''$_k$）"))
    ax3.set_ylabel(L("share (%)", "占比（%）"))
    ax3.set_xlim(-1, n + 2.5)
    ax3.set_ylim(0, 116)
    ax3.legend(fontsize=7, loc="upper left", framealpha=0.9)
    lab_sb = ax3.text(0, 0, "", fontsize=7.5, color="#1f6fb4", ha="left", va="top")
    lab_sc = ax3.text(0, 0, "", fontsize=7.5, color="#d1462f", ha="left", va="bottom")

    # ---- ④ 回溯标尺 ----
    ax4 = fig.add_subplot(gs[1, 1])
    ax4.set_xscale("log")
    ax4.set_xlim(r_out[0] * 0.72, r_out[-1] * 1.55)
    ax4.set_ylim(0, 1)
    ax4.set_yticks([])
    ax4.axvspan(box_len / 2.0, r_out[-1] * 1.55, color="#e9e4d9", alpha=0.65, lw=0)
    ax4.axvline(box_len / 2.0, color="#8a7f6a", lw=1.0, ls="--")
    ax4.plot([r_out[0], r_out[-1]], [0.5, 0.5], "-", color="#222", lw=1.0)
    ax4.plot(r_out, [0.5] * n, "|", color="#222", ms=7, mew=1.0)
    ax4.text(box_len / 2.0 * 1.10, 0.95, L(f"box edge {box_len:.0f} Mpc",
                                           f"盒边 {box_len:.0f} Mpc"),
             fontsize=7.5, color="#6b6151", ha="left", va="top")
    ax4.text(r_out[-1] * 1.45, 0.74, L("R > L/2:\nperiodic images only",
                                       "R > L/2：\n只剩周期像"),
             fontsize=8, color="#7a6f5a", ha="right", va="center")
    ptr = ax4.plot([r_out[0], r_out[0]], [0.5, 0.5], "v", color="#1f6fb4", ms=10)[0]
    ax4.set_xlabel(L("comoving distance from the observed cell  R (Mpc)",
                     "观测格点到该档源区的共动距离 R（共动 Mpc）"))
    info = ax4.text(0.5, 0.10, "", transform=ax4.transAxes, ha="center", va="bottom",
                    fontsize=8.5, color="#222",
                    bbox=dict(fc="white", ec="#ddd", alpha=0.92, pad=2.6))

    fig.suptitle(
        L("The X-ray source term is a sum over lookback shells: the shell radius R_k is the\n"
          "comoving distance to that shell of sources, and comoving distance alone fixes z''_k.",
          f"X 射线源项 = 沿回溯历史的逐档求和：壳层半径 R$_k$ 就是观测格点到该档源区的共动距离，\n"
          f"共动距离唯一决定 z''$_k$ —— 半径同时是回溯距离与历史时刻"
          f"（本组 z'' 跨 {z_avg.min():.2f} → {z_avg.max():.2f}，"
          f"R 跨 {r_out[0]:.2f} → {r_out[-1]:.0f} 共动 Mpc）"),
        fontsize=11.5)
    fig.text(0.075, 0.100,
             L(f"One shell per frame, k = 0 ... {n - 1}: frame k folds the k-th shell into the "
               f"sum. Panel 2 uses a fixed colour bar, so its first frames are deliberately dim "
               f"(cumulative share by box mean: k=0 {csb[0] * 100:.2f}%, k=8 {csb[8] * 100:.1f}%); "
               f"the absolute weight is read off panel 3.",
               f"一帧一档（k = 0 … {n - 1}）：第 k 帧把第 k 档折进求和。② 用固定色标，"
               f"前十几帧刻意偏暗（全盒平均口径的累积占比 k=0 只有 {csb[0] * 100:.2f}%、"
               f"k=8 才 {csb[8] * 100:.1f}%），绝对量看 ③ 的累积曲线。"),
             fontsize=8.4, color="#333")
    fig.text(0.075, 0.058,
             L("Source term only, no absorption: each shell's e^-tau is looked up in the spin "
               "temperature by the cell's own ionisation fraction. Shell 0 has R_inner = 0, so "
               f"no filtering is applied (corr = {m['corr_full']:.6f} with halo_xray).",
               f"只演源项、不含吸收：逐档 e$^{{-τ}}$ 在自旋温度里按格点自己的电离分数查表；"
               f"第 0 档 R$_\\mathrm{{inner}}$=0 不做环形平均，就是该红移的原始源场"
               f"（与 halo_xray 相关 {m['corr_full']:.6f}）。"),
             fontsize=8.4, color="#333")
    fig.text(0.075, 0.016,
             L(f"Parameters: HII_DIM={dim}, BOX_LEN={box_len:.0f} Mpc, N_STEP_TS={n}, "
               f"R_MAX_TS={d['r_max_ts']:.0f} Mpc, CHMF-SAMPLER, z={float(d['z_obs']):.0f}.",
               f"参数：HII_DIM={dim}、BOX_LEN={box_len:.0f} Mpc、N_STEP_TS={n}、"
               f"R_MAX_TS={d['r_max_ts']:.0f} Mpc、CHMF-SAMPLER、z={float(d['z_obs']):.0f}。"),
             fontsize=8.4, color="#333")
    if not CJK:
        fig.text(0.5, 0.002, "no CJK font found -> English labels", ha="center",
                 fontsize=7, color="#999")

    total = n + max(0, args.hold)

    def draw(i: int):
        k = min(i, n - 1)

        # ① 本档的环形平均源
        im1.set_data(np.ma.masked_less_equal(filt[k][i0], 0.0))
        r_cells = r_out[k] / cell
        if r_cells * 0.5 < dim * 0.7:
            ring.set_visible(True)
            ring.set_radius(r_cells)
            note1.set_text(L(f"ring: R = {r_out[k]:.1f} Mpc = {r_cells:.1f} cells",
                             f"虚线圆 R={r_out[k]:.1f} Mpc = {r_cells:.1f} 个体元"))
        else:
            ring.set_visible(False)
            note1.set_text(L(f"R = {r_out[k]:.0f} Mpc: past the box, periodic images only",
                             f"R={r_out[k]:.0f} Mpc 已出盒，只剩周期像（盒均值）"))
        tail = (L("\n(R_inner = 0: unfiltered, the raw field)",
                  "\nR$_{\\rm inner}$=0，未滤波，就是原始源场") if k == 0 else "")
        ax1.set_title(L(f"1. shell k = {k}: ring-averaged source\n"
                        f"R = {r_out[k]:.1f} Mpc, z'' = {z_avg[k]:.2f}",
                        f"① 第 {k} 档环形平均源　R$_k$ = {r_out[k]:.1f} Mpc\n"
                        f"z'' = {z_avg[k]:.2f}{tail}"), fontsize=10)

        # ② 权重归一的累加
        ra = run[k]
        im2.set_data(np.ma.masked_less_equal(ra[i0], 0.0))
        note2.set_text(L(f"rms/mean = {ra.std() / ra.mean() * 100:.0f}%",
                         f"当前相对起伏 {ra.std() / ra.mean() * 100:.0f}%"))
        ax2.set_title(L(f"2. weight-normalised sum, shells 0..{k}\n"
                        f"rms/mean = {ra.std() / ra.mean() * 100:.0f}%",
                        f"② 权重归一的累加（第 0…{k} 档）\n"
                        f"起伏 {ra.std() / ra.mean() * 100:.0f}%"
                        f"（原始源场 {filt[0].std() / filt[0].mean() * 100:.0f}%）"),
                      fontsize=10)

        # ③ 逐档账本：本档柱点亮，两条累积曲线走到当前档
        for j, b in enumerate(bars):
            b.set_facecolor("#1f6fb4" if j <= k else "#ccd6e0")
            b.set_alpha(0.9 if j <= k else 0.65)
        ln_sb.set_data(kx[:k + 2], 100 * csb[:k + 2])
        ln_sc.set_data(kx[:k + 2], 100 * csc[:k + 2])
        lab_sb.set_position((k + 0.35, max(100 * csb[k], 8.0)))
        lab_sb.set_text(L(f"box mean {csb[k] * 100:.1f}%",
                          f"全盒平均累积 {csb[k] * 100:.1f}%"))
        lab_sc.set_position((k + 0.35, min(100 * csc[k], 100.0) + 4))
        lab_sc.set_text(L(f"brightest cell {csc[k] * 100:.0f}%",
                          f"最亮格点累积 {csc[k] * 100:.0f}%"))
        ax3.set_title(L(f"3. ledger: this shell = {sb[k] * 100:.2f}% of the total",
                        f"③ 逐档账本：本档占全量 {sb[k] * 100:.2f}%，已累加到第 {k} 档"),
                      fontsize=10)

        # ④ 回溯标尺
        ptr.set_xdata([r_out[k], r_out[k]])
        info.set_text(L(f"k = {k}    R = {r_out[k]:.1f} Mpc    z'' = {z_avg[k]:.4f}\n"
                        f"Δz'' = {dz[k]:.4f}    Δt = {abs(dtdz[k] * dz[k]):.3e} s    "
                        f"(1+z'')^-a = {(1 + z_avg[k]) ** (-spec):.4f}\n"
                        f"shell weight {wsh[k] * 100:.2f}%, cumulative {wcum[k] * 100:.1f}%",
                        f"第 {k} 档　R = {r_out[k]:.1f} Mpc　z'' = {z_avg[k]:.4f}\n"
                        f"Δz'' = {dz[k]:.4f}　Δt = {abs(dtdz[k] * dz[k]):.3e} s　"
                        f"(1+z'')$^{{-α}}$ = {(1 + z_avg[k]) ** (-spec):.4f}\n"
                        f"本档权重占比 {wsh[k] * 100:.2f}%　累积 {wcum[k] * 100:.1f}%"
                        f"（对数轴上档间距不匀）"))
        print(f"  帧 {i + 1}/{total}：第 {k} 档  R = {r_out[k]:.1f} Mpc  "
              f"z'' = {z_avg[k]:.3f}")
        return [im1, im2, ptr]

    print(f"画 {total} 帧（{n} 档 + 末帧停 {total - n} 帧，fps={args.fps}）")
    anim = FuncAnimation(fig, draw, frames=total, interval=1000.0 / args.fps, blit=False)

    if args.show:
        plt.show()
        return
    anim.save(args.out, writer=PillowWriter(fps=args.fps))
    if args.png:
        # 动画跑完，画布停在末帧，存档就是收官状态
        png = os.path.splitext(args.out)[0] + ".png"
        fig.savefig(png, dpi=110, bbox_inches="tight")
        print(f"写出 {png}")
    plt.close(fig)
    print(f"写出 {args.out}（{total} 帧，{os.path.getsize(args.out) / 1e6:.1f} MB）")


if __name__ == "__main__":
    main()
