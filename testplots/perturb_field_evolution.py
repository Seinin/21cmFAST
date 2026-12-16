"""Two-dimensional movie of the gravitational-perturbation step (chain section 3.4).

One and the same box is pushed through a list of redshifts with ``perturb_field``,
and each panel shows one of the physics points behind that step:

    top-left      the density contrast of one slice, on a fixed colour scale --
                  the pattern stays put while the amplitude grows
    top-right     the same slice with the in-plane velocity as arrows --
                  matter flows out of the voids into the knots
    bottom-left   the one-point histogram of delta -- the PDF widens with time,
                  the -1 floor is enforced but is not reached here
    bottom-right  the spherically averaged power spectrum -- the whole curve
                  shifts up while keeping its shape

Switches: this run uses the default ``PERTURB_ON_HIGH_RES = False`` and
``SMOOTH_EVOLVED_DENSITY_FIELD = False``, so the voxel-scale top-hat and the
gaussian smoothing of that step are not active here (they only act on the
high-resolution branch). ``KEEP_3D_VELOCITIES = True`` is set purely so that the
in-plane velocity components exist and can be drawn; the chain itself only keeps
the line-of-sight component by default.

Run it with the project virtual environment::

    .venv/bin/python testplots/perturb_field_evolution.py

The animation is written to ``testplots/perturb_field_evolution.gif`` next to this
file (about a minute on one core; the boxes are deliberately small).
"""

from __future__ import annotations

from pathlib import Path

import matplotlib
import numpy as np

matplotlib.use("Agg")

import matplotlib.pyplot as plt
from matplotlib.animation import FuncAnimation, PillowWriter

import py21cmfast as p21c

HII_DIM = 64
BOX_LEN = 200.0  # Mpc
REDSHIFTS = (20.0, 17.0, 14.0, 11.5, 9.5, 8.0, 7.0, 6.5, 6.0)
SEED = 1234
ARROW_STRIDE = 4  # draw one velocity arrow every N cells of the slice
OUTFILE = Path(__file__).with_name("perturb_field_evolution.gif")


def make_inputs() -> p21c.InputParameters:
    """A small box with the default 2LPT perturbation algorithm."""
    return p21c.InputParameters(
        random_seed=SEED,
        simulation_options=p21c.SimulationOptions(HII_DIM=HII_DIM, BOX_LEN=BOX_LEN),
        matter_options=p21c.MatterOptions(
            PERTURB_ALGORITHM="2LPT",
            KEEP_3D_VELOCITIES=True,
        ),
    )


def as_box(field) -> np.ndarray:
    """Pull the data out of an output field wrapper as a plain float64 array."""
    for candidate in (getattr(field, "value", None), field):
        if candidate is None:
            continue
        try:
            return np.array(candidate, dtype=np.float64)
        except (TypeError, ValueError):
            continue
    raise TypeError(f"cannot read a numpy array out of {type(field)}")


def run_chain(inputs: p21c.InputParameters) -> dict[str, np.ndarray]:
    """Return the perturbed density and velocity boxes at every redshift."""
    ics = p21c.compute_initial_conditions(inputs=inputs)
    density, velocity_x, velocity_y = [], [], []
    for z in REDSHIFTS:
        pf = p21c.perturb_field(redshift=z, inputs=inputs, initial_conditions=ics)
        density.append(as_box(pf.density))
        velocity_x.append(as_box(pf.velocity_x))
        velocity_y.append(as_box(pf.velocity_y))
        print(f"  z = {z:>4.1f}  rms(delta) = {density[-1].std():.4f}", flush=True)
    return {
        "density": np.stack(density),
        "velocity_x": np.stack(velocity_x),
        "velocity_y": np.stack(velocity_y),
    }


def binned_power(box: np.ndarray, box_len: float, nbins: int = 26):
    """Spherically averaged power spectrum of a cubic box (arbitrary normalisation)."""
    shape = box.shape
    fk = np.fft.fftn(box)
    freqs = [np.fft.fftfreq(n, d=box_len / n) * 2.0 * np.pi for n in shape]
    kx, ky, kz = np.meshgrid(*freqs, indexing="ij")
    kmag = np.sqrt(kx**2 + ky**2 + kz**2)

    power = np.abs(fk) ** 2 * box_len**3 / float(np.prod(shape)) ** 2
    edges = np.linspace(0.0, kmag.max(), nbins + 1)
    which = np.clip(np.digitize(kmag.ravel(), edges) - 1, 0, nbins - 1)
    counts = np.bincount(which, minlength=nbins).astype(float)
    sums = np.bincount(which, weights=power.ravel(), minlength=nbins)
    keep = counts > 0
    k_centres = 0.5 * (edges[:-1] + edges[1:])[keep]
    return k_centres, sums[keep] / counts[keep]


def main() -> None:
    inputs = make_inputs()
    print("computing initial conditions and perturbed fields ...", flush=True)
    boxes = run_chain(inputs)

    mid = boxes["density"].shape[-1] // 2
    slices = boxes["density"][:, :, :, mid]
    vel_x = boxes["velocity_x"][:, :, :, mid]
    vel_y = boxes["velocity_y"][:, :, :, mid]
    spectra = [binned_power(b, BOX_LEN) for b in boxes["density"]]

    vmax = float(max(np.percentile(np.abs(s), 99.5) for s in slices))
    dmax = float(max(s.max() for s in slices))
    hist_edges = np.linspace(-1.0, dmax, 80)

    stride = ARROW_STRIDE
    grid = np.arange(0, HII_DIM, stride)
    yy, xx = np.meshgrid(grid, grid, indexing="ij")
    speed_max = float(
        max(np.hypot(vel_x[i], vel_y[i]).max() for i in range(len(REDSHIFTS)))
    )

    pk_all = np.concatenate([p for _, p in spectra])
    p_lo, p_hi = float(pk_all.min()) * 0.5, float(pk_all.max()) * 2.0

    fig, axes = plt.subplots(2, 2, figsize=(14.0, 11.0), constrained_layout=True)
    ax_img, ax_flow = axes[0]
    ax_hist, ax_pow = axes[1]

    image = ax_img.imshow(
        slices[0], origin="lower", cmap="RdBu_r", vmin=-vmax, vmax=vmax,
        interpolation="nearest",
    )
    fig.colorbar(image, ax=ax_img, shrink=0.85, label=r"$\delta$")

    ax_flow.imshow(
        slices[0], origin="lower", cmap="RdBu_r", vmin=-vmax, vmax=vmax,
        interpolation="nearest", alpha=0.85,
    )
    # one fixed scale for every frame: the arrows really do get longer as the
    # flow strengthens, and the longest one spans about half the slice
    arrow_scale = speed_max / (0.5 * HII_DIM) if speed_max else 1.0
    quiver = ax_flow.quiver(
        xx, yy, vel_x[0][yy, xx], vel_y[0][yy, xx],
        color="black", pivot="middle", alpha=0.8,
        angles="xy", scale_units="xy", scale=arrow_scale,
    )

    def update(i: int):
        image.set_data(slices[i])
        ax_img.set_title(
            f"$\\delta$ of one slice, $z$ = {REDSHIFTS[i]:.1f}\n"
            f"rms = {slices[i].std():.4f}  (pattern frozen, amplitude growing)",
            fontsize=11,
        )

        quiver.set_UVC(vel_x[i][yy, xx], vel_y[i][yy, xx])
        ax_flow.set_title(
            f"same slice with in-plane velocity, $z$ = {REDSHIFTS[i]:.1f}\n"
            "arrows: matter streams out of the voids into the knots "
            "(one fixed arrow scale for every frame)",
            fontsize=11,
        )

        ax_hist.clear()
        ax_hist.hist(
            slices[i].ravel(), bins=hist_edges, density=True,
            histtype="stepfilled", color="#3b6ea5", alpha=0.75,
        )
        ax_hist.axvline(-1.0, color="crimson", ls="--", lw=1.4)
        ax_hist.annotate(
            r"$\delta=-1$: the enforced floor", xy=(-1.0, 0.5),
            xycoords=("data", "axes fraction"), xytext=(6, 0),
            textcoords="offset points", color="crimson", fontsize=9, va="center",
        )
        ax_hist.set_yscale("log")
        ax_hist.set_xlim(-1.05, hist_edges[-1])
        ax_hist.set_xlabel(r"$\delta$")
        ax_hist.set_ylabel("one-point PDF")
        ax_hist.set_title(
            f"histogram of $\\delta$, $z$ = {REDSHIFTS[i]:.1f}\n"
            "the PDF widens; the floor is never reached in this box",
            fontsize=11,
        )

        ax_pow.clear()
        k, p = spectra[i]
        ax_pow.loglog(k, p, "-", color="#a5473b", lw=1.8)
        ax_pow.set_xlim(k[0] * 0.8, k[-1] * 1.3)
        ax_pow.set_ylim(p_lo, p_hi)
        ax_pow.set_xlabel(r"$k\ \mathrm{[Mpc^{-1}]}$")
        ax_pow.set_ylabel("P(k) [arb. units]")
        ax_pow.set_title(
            f"power spectrum, $z$ = {REDSHIFTS[i]:.1f}\n"
            "the curve shifts up, keeping its shape",
            fontsize=11,
        )

        fig.suptitle(
            f"gravitational perturbation, {BOX_LEN:.0f} Mpc box, "
            f"{inputs.matter_options.PERTURB_ALGORITHM} displacement "
            f"(frame {i + 1}/{len(REDSHIFTS)})",
            fontsize=13,
        )
        return ()

    frames = list(range(len(REDSHIFTS))) + [len(REDSHIFTS) - 1] * 2
    animation = FuncAnimation(fig, update, frames=frames, interval=600)
    animation.save(OUTFILE, writer=PillowWriter(fps=1.5))
    plt.close(fig)
    print(f"wrote {OUTFILE}", flush=True)


if __name__ == "__main__":
    main()
