#!/usr/bin/env python
"""打印一个 HDF5 文件的结构：组、属性、数据集（名称 / dtype / 形状），不打印数值。

    .venv/bin/python scripts/inspect_h5.py                      # 默认 out/initial_conditions.h5
    .venv/bin/python scripts/inspect_h5.py 别的文件.h5

访问方式就三行：

    import h5py
    with h5py.File("out/initial_conditions.h5", "r") as f:
        data = f["InitialConditions/OutputFields/hires_density"][()]   # ndarray
"""

import sys
from pathlib import Path

import h5py
import numpy as np


def show_attrs(obj, indent: int) -> None:
    """属性逐条打印：h5 里所有输入参数都存在这里。"""
    for key, value in obj.attrs.items():
        if isinstance(value, (bytes, np.bytes_)):
            value = bytes(value).decode("utf-8", "replace")
        print(f"{'  ' * indent}@{key} = {value}")


def show_dataset(dset: h5py.Dataset, indent: int) -> None:
    """数据集：只报名称、dtype 与形状，不读也不打里面的数值。"""
    pad = "  " * indent
    print(f"{pad}{dset.name}   {dset.dtype}  {tuple(dset.shape)}")
    show_attrs(dset, indent + 1)


def walk(group: h5py.Group, indent: int = 1) -> None:
    """按名字排序递归：组只打名字与属性，数据集交给 show_dataset。"""
    for name in sorted(group):
        node = group[name]
        if isinstance(node, h5py.Group):
            print(f"{'  ' * indent}{node.name}/")
            show_attrs(node, indent + 1)
            walk(node, indent + 1)
        else:
            show_dataset(node, indent)


DEFAULT_PATH = Path(__file__).resolve().parents[1] / "out" / "initial_conditions.h5"


def main() -> int:
    # 不带参数就跑默认那份（`run_initial_conditions.py` 的产物），免得编辑器里一按运行就报用法
    if len(sys.argv) > 2:
        print("用法: python scripts/inspect_h5.py [文件.h5]")
        return 2

    path = Path(sys.argv[1]) if len(sys.argv) == 2 else DEFAULT_PATH
    if not path.exists():
        print(f"找不到 {path}，先跑 scripts/run_initial_conditions.py")
        return 1

    with h5py.File(path, "r") as handle:
        print(f"{path}  （{path.stat().st_size / 1024 / 1024:.2f} MB）")
        show_attrs(handle, 0)
        walk(handle)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
