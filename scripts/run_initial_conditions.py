#!/usr/bin/env python
"""跑一次 InitialConditions，把产物写成 h5，再把这份 h5 的结构打出来。

用法：

    .venv/bin/python scripts/run_initial_conditions.py
    .venv/bin/python scripts/run_initial_conditions.py --box-len 100 --hii-dim 48
    .venv/bin/python scripts/run_initial_conditions.py --out out/ic.h5 --stats

只做三件事：建输入 → 跑 `compute_initial_conditions` → `write_output_to_hdf5`，
然后把这个文件当作"格式样本"逐层打印（组、数据集、形状、dtype、分块、压缩、属性）。
"""

from __future__ import annotations

import argparse
import os
import time
from pathlib import Path

import h5py
import numpy as np

from py21cmfast import (
    InputParameters,
    __version__,
    compute_initial_conditions,
    create_params_from_template,
)
from py21cmfast.io.h5 import write_output_to_hdf5

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = REPO_ROOT / "out" / "initial_conditions.h5"


def parse_args() -> argparse.Namespace:
    """命令行只暴露几个"决定盒子多大"的旋钮，其余一律走模板。"""
    parser = argparse.ArgumentParser(description="跑 InitialConditions 并查看产物 h5 的格式")
    parser.add_argument("--template", default="size-tiny", help="参数模板名（见 templates/manifest.toml）")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="产物 h5 路径")
    parser.add_argument("--box-len", type=float, default=None, help="盒子边长（Mpc），默认取模板值")
    parser.add_argument("--hii-dim", type=int, default=None, help="低分辨率网格边长，默认取模板值")
    parser.add_argument("--dim", type=int, default=None, help="高分辨率网格边长，默认 2×HII_DIM")
    parser.add_argument("--seed", type=int, default=42, help="随机种子：同种子必然得到同一实现")
    parser.add_argument("--stats", action="store_true", help="顺带算每个数据集的 min/mean/max")
    parser.add_argument("--no-run", action="store_true", help="不重跑，只打印 --out 已有文件的格式")
    parser.add_argument("--quiet", action="store_true", help="把 C 侧的日志（直接写 stderr）丢掉，只看结果")
    return parser.parse_args()


def build_inputs(args: argparse.Namespace) -> InputParameters:
    """模板 + 覆盖值 → InputParameters。覆盖值只在给了的时候才写，免得盖掉模板里的设定。"""
    overrides: dict[str, object] = {}
    if args.box_len is not None:
        overrides["BOX_LEN"] = args.box_len
    if args.hii_dim is not None:
        overrides["HII_DIM"] = args.hii_dim
    if args.dim is not None:
        overrides["DIM"] = args.dim

    return InputParameters(**create_params_from_template(args.template, **overrides), random_seed=args.seed)


def run_ic(inputs: InputParameters):
    """跑初始条件。返回的对象里装着 lowres/hires 的密度与速度（是否都有取决于开关）。"""
    started = time.perf_counter()
    initial_conditions = compute_initial_conditions(inputs=inputs)
    return initial_conditions, time.perf_counter() - started


def _short(value: object, width: int = 46) -> str:
    """属性值的一行摘要：数组只报形状，字符串超长截断，bytes 解码。"""
    if isinstance(value, np.ndarray):
        if value.size == 1:
            return str(value.reshape(-1)[0])
        return f"ndarray{value.shape}"
    if isinstance(value, (bytes, np.bytes_)):
        value = bytes(value).decode("utf-8", "replace")
    text = str(value)
    return text if len(text) <= width else text[: width - 1] + "…"


def _attrs_line(obj: h5py.Group | h5py.Dataset, limit: int = 6) -> str:
    """把属性压成一行；条目多时只列前几条并注明总数。"""
    keys = list(obj.attrs)
    if not keys:
        return ""
    shown = ", ".join(f"{key}={_short(obj.attrs[key])}" for key in keys[:limit])
    more = "" if len(keys) <= limit else f" …（共 {len(keys)} 项）"
    return f"  attrs: {shown}{more}"


def _dataset_line(dset: h5py.Dataset, show_stats: bool) -> str:
    """一个数据集的一行说明：dtype、形状、体积、分块与压缩，可选统计。"""
    size = dset.size * dset.dtype.itemsize
    parts = [f"{dset.dtype}", f"{tuple(dset.shape)}", f"{size / 1024 / 1024:.2f} MB"]
    if dset.chunks:
        parts.append(f"chunk={dset.chunks}")
    if dset.compression:
        parts.append(f"压缩={dset.compression}")
    if show_stats and dset.size and dset.dtype.kind in "fiu":
        data = dset[()] if dset.size <= 2**24 else dset[:]
        parts.append(
            f"min={np.nanmin(data):.4g} mean={np.nanmean(data):.4g} max={np.nanmax(data):.4g}"
        )
    return "   " + "  ".join(parts) + _attrs_line(dset)


def dump_group(group: h5py.Group | h5py.File, indent: int = 0, show_stats: bool = False) -> None:
    """递归打印：组在前、数据集在后，各自按名字排序，缩进表示层级。"""
    pad = "  " * indent
    names = sorted(group, key=lambda name: (not isinstance(group[name], h5py.Group), name))
    for name in names:
        node = group[name]
        if isinstance(node, h5py.Group):
            print(f"{pad}{name}/" + _attrs_line(node))
            dump_group(node, indent + 1, show_stats)
        else:
            print(f"{pad}{name}{_dataset_line(node, show_stats)}")


def main() -> int:
    args = parse_args()
    # C 侧的日志是 `fprintf(stderr, ...)` 写出来的，改 Python 的 logger 级别压不住，
    # 只能在文件描述符这一层把 2 号重定向到 /dev/null；脚本自己的输出走 stdout，不受影响
    if args.quiet:
        os.dup2(os.open(os.devnull, os.O_WRONLY), 2)
    out: Path = args.out if args.out.is_absolute() else REPO_ROOT / args.out

    print(f"py21cmFAST {__version__}")

    if not args.no_run:
        inputs = build_inputs(args)
        sim = inputs.simulation_options
        print(
            f"模板 {args.template} ｜ HII_DIM {sim.HII_DIM} ｜ DIM {sim.DIM} ｜ "
            f"BOX_LEN {sim.BOX_LEN} Mpc ｜ seed {inputs.random_seed}"
        )
        initial_conditions, elapsed = run_ic(inputs)
        print(f"跑完，用时 {elapsed:.2f} s")

        out.parent.mkdir(parents=True, exist_ok=True)
        write_output_to_hdf5(initial_conditions, out)
        print(f"已写出 {out}（{out.stat().st_size / 1024 / 1024:.2f} MB）")

        print("\nPython 侧看到的字段：")
        for name in initial_conditions.arrays:
            # `Array.value` 在 4.3 起已弃用；直接从结构体上取，拿到的是普通 ndarray
            data = initial_conditions.get(name)
            shape = None if data is None else tuple(np.asarray(data).shape)
            print(f"  {name:<16} {'已算出 ' + str(shape) if shape else '未算出（None）'}")

    if not out.exists():
        print(f"\n找不到 {out}，先跑一次（去掉 --no-run）再来看格式。")
        return 1

    print(f"\nh5 结构：{out}")
    with h5py.File(out, "r") as handle:
        print("/" + _attrs_line(handle))
        dump_group(handle, 1, args.stats)

    print(
        "\n格式约定：\n"
        "  · 每个输出结构体一个组（这里只有 InitialConditions），组名就是结构体名；\n"
        "  · 每个场是该组下 OutputFields/ 的一个数据集，float32、C 序、形状等于网格；\n"
        "  · 参数不进数据集，全部写在 InputParameters/<结构体>/ 的 attrs 里（含 cosmo_tables）；\n"
        "  · 数据集不带单位属性，单位按源码约定（密度是 δ，速度见 InitialConditions.c 的写入处）；\n"
        "  · 顶层 attrs 的 21cmFAST-version 决定这份文件能不能被当前版本直接读。"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
