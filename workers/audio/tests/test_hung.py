"""An ffmpeg or ffprobe that stops answering is stopped, tried once more, and then named. Stand-ins:
shell scripts put first on the PATH, each noting its pid.

A stand-in may start late on a busy Mac, later than a test's quiet limit. So no look at it counts as
quiet until it says it is up, by writing its pid: the shell's `up`, when it has done all it does before
it hangs."""

import gc
import os
import subprocess
import sys
import time
import warnings

import pytest
from conftest import speechy

import fv_audio.audio_io as audio_io
import fv_audio.follow as follow
import fv_audio.transcript as transcript
from fv_audio.audio_io import write_wav
from fv_audio.task import JobError

SENTENCE = "stopped answering twice while .*try again; if it happens again, restart framevise"
# Ends by itself after 20 s, should a test fail to stop it.
HANGS = "up; sleep 20"
# Hangs the first time only, having written half of its output.
HANGS_ONCE = 'if [ -e "$here/again" ]; then printf whole; exit 0; fi; touch "$here/again"; printf half; up; sleep 20'
# Hangs with a child blocked on a pipe nothing reads.
FULL_PIPE = "up; yes | sleep 20"


def works(whose: str) -> str:
    """Python that says `whose` pid is up, then takes 30 turns of 0.1 s of processor time each."""
    return (
        f"'{sys.executable}' -c 'import os, time\nopen(os.environ[\"UP\"], \"w\").write(str(os.{whose}()))\n"
        "for _ in range(30):\n t=time.process_time()+0.1\n while time.process_time()<t: pass\n time.sleep(0.06)'"
    )


@pytest.fixture
def stand_in(tmp_path, monkeypatch):
    """`make(body, name)` puts a program of that name first on the PATH and returns its starts' pids."""
    cpu_seconds = audio_io._cpu_seconds

    def make(body: str, name: str = "ffmpeg", quiet: float = 1.5):
        here = tmp_path / "bin"
        here.mkdir(exist_ok=True)
        (here / name).write_text(
            f"#!/bin/sh\nhere='{here}'\nexport UP=\"$here/up\"\nup() {{ echo $$ > \"$UP\"; }}\n"
            f'echo $$ >> "$here/pids"\n{body}\n'
        )
        (here / name).chmod(0o755)
        monkeypatch.setenv("PATH", f"{here}{os.pathsep}{os.environ['PATH']}")
        monkeypatch.setattr(audio_io, "QUIET_SECONDS", quiet)

        def cpu_of_one_that_is_up(pid: int):
            try:
                up = int((here / "up").read_text())
            except (OSError, ValueError):
                return None
            return cpu_seconds(pid) if up == pid else None  # a look that learns nothing is not counted

        monkeypatch.setattr(audio_io, "_cpu_seconds", cpu_of_one_that_is_up)

        def starts() -> list[int]:
            return [int(line) for line in (here / "pids").read_text().split()]

        return starts

    return make


def shell_of(args, **kwargs):
    return audio_io.run_program(args, "reading a.wav", **kwargs)


def none_left(starts) -> None:
    """No process is left in the group of this test run that a start of the stand-in made."""
    table = subprocess.run(["ps", "-A", "-o", "pid=,ppid="], capture_output=True, text=True, check=True).stdout
    parents = {int(a): int(b) for a, b in (line.split() for line in table.splitlines())}
    for pid in starts():
        assert pid not in parents, f"{pid} is still there"
    mine = os.getpgrp()
    left = subprocess.run(["ps", "-A", "-o", "pgid=,command="], capture_output=True, text=True, check=True).stdout
    for line in left.splitlines():
        group, command = line.split(None, 1)
        assert not (int(group) == mine and command in ("yes", "sleep 20")), f"left behind: {command}"


@pytest.mark.parametrize("body", [HANGS, FULL_PIPE])
def test_a_hung_program_is_stopped_tried_once_more_and_named(stand_in, body):
    starts = stand_in(body)
    with pytest.raises(audio_io.Hung, match=f"ffmpeg {SENTENCE}"):
        shell_of(["ffmpeg"])
    assert len(starts()) == 2
    none_left(starts)


def test_one_that_hangs_only_the_first_time_ends_well(stand_in):
    starts = stand_in(HANGS_ONCE, quiet=2.0)
    assert shell_of(["ffmpeg"]).stdout == b"whole"
    assert len(starts()) == 2
    none_left(starts)


# The first try writes more than the second, so that what it left would show.
WRITES_LESS_AGAIN = (
    'if [ -e "$here/again" ]; then printf whole; exit 0; fi; touch "$here/again"; printf half-written; up; sleep 20'
)


# A file the output is added to, and one that had its length already, as `filtered` gives ffmpeg.
@pytest.mark.parametrize("length", [0, 20], ids=["appended", "preallocated"])
def test_a_file_it_wrote_to_is_as_it_was_before_the_second_try(stand_in, tmp_path, length):
    starts = stand_in(WRITES_LESS_AGAIN, quiet=2.0)
    with open(tmp_path / "out", "wb+", buffering=0) as out:
        out.write(b"before:" + bytes(length))
        out.seek(len(b"before:"))
        shell_of(["ffmpeg"], stdout=out)
        out.seek(0)
        assert out.read() == b"before:whole" + bytes(max(0, length - len(b"whole")))
    assert len(starts()) == 2  # the first did begin: it is stopped only once it has written


# Their room under the 3 s limit: a step of 0.25 s may take 12 times that; the processor ones need 0.2 s
# of it in 3 s, under a tenth of one processor.
@pytest.mark.parametrize(
    "body",
    [
        "up; i=0; while [ $i -lt 20 ]; do i=$((i+1)); echo $i; sleep 0.25; done",
        f"exec {works('getpid')}",
        # The same in a child of a wrapper script, which itself only waits.
        f"{works('getppid')}; exit 0",
    ],
    ids=["says", "works", "wrapped"],
)
def test_a_slow_program_that_moves_is_never_stopped(stand_in, body):
    starts = stand_in(body, quiet=3.0)
    began = time.monotonic()
    assert shell_of(["ffmpeg"]).returncode == 0
    assert time.monotonic() - began > 3
    assert len(starts()) == 1


def test_a_look_that_learns_nothing_is_not_counted(stand_in):
    # It never says it is up, so no look at it learns a processor time.
    starts = stand_in("sleep 5; exit 0", quiet=0.6)
    assert shell_of(["ffmpeg"]).returncode == 0
    assert len(starts()) == 1


def test_one_that_fails_by_itself_is_not_tried_again(stand_in):
    starts = stand_in("echo broken >&2; exit 3")
    done = shell_of(["ffmpeg"])
    assert (done.returncode, done.stderr) == (3, b"broken\n")
    assert len(starts()) == 1


@pytest.mark.parametrize(
    "call",
    [
        lambda path: audio_io.load(path),
        lambda path: audio_io.ffmpeg_filter(speechy(0.1)[:, None].repeat(2, 1), "anull"),
        lambda path: follow.decode(path),
        lambda path: follow.filtered(follow.Track(4800), "anull"),
    ],
    ids=["load", "ffmpeg_filter", "decode", "filtered"],
)
def test_every_ffmpeg_of_the_worker_is_watched(stand_in, tmp_path, call):
    write_wav(tmp_path / "a.wav", speechy(0.1))
    starts = stand_in(HANGS, quiet=1.5)
    with pytest.raises(audio_io.Hung, match=f"ffmpeg {SENTENCE}"):
        call(tmp_path / "a.wav")
    assert len(starts()) == 2
    none_left(starts)


def test_a_hung_ffprobe_is_not_called_a_broken_file(stand_in, tmp_path):
    write_wav(tmp_path / "a.wav", speechy(0.1))
    starts = stand_in(HANGS, "ffprobe", quiet=1.5)
    with pytest.raises(JobError, match=f"ffprobe {SENTENCE}"):
        transcript.probe(tmp_path / "a.wav")
    assert len(starts()) == 2


def test_nor_is_a_hung_decode_of_it(stand_in, tmp_path):
    write_wav(tmp_path / "a.wav", speechy(0.1))
    stand_in(HANGS, quiet=1.5)
    with pytest.raises(JobError, match=f"ffmpeg {SENTENCE}"):
        transcript.sound_of(tmp_path / "a.wav")


def test_no_pipe_is_left_for_the_collector_to_close(stand_in):
    stand_in("echo no such filter >&2; exit 1")
    with warnings.catch_warnings(record=True) as warned:
        warnings.simplefilter("always")
        audio_io.run_program(["ffmpeg"], "reading a.wav", data=bytes(8_000_000))
        gc.collect()
    assert [str(w.message) for w in warned if w.category is ResourceWarning] == []
