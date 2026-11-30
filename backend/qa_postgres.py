"""Executa módulos unittest em um PostgreSQL temporário restrito ao loopback."""

import argparse
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile

import psycopg


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-bin", type=Path, help="Pasta dos executáveis initdb e pg_ctl")
    parser.add_argument("modules", nargs="+", help="Módulos ou casos do unittest")
    args = parser.parse_args()
    binary = args.pg_bin
    if binary is None:
        initdb = shutil.which("initdb")
        if not initdb:
            parser.error("Informe --pg-bin ou coloque os binários do PostgreSQL no PATH.")
        binary = Path(initdb).parent
    suffix = ".exe" if os.name == "nt" else ""
    initdb, pg_ctl = (binary / (tool + suffix) for tool in ("initdb", "pg_ctl"))
    if not initdb.is_file() or not pg_ctl.is_file():
        parser.error("A pasta deve conter initdb e pg_ctl da mesma instalação.")
    password = secrets.token_urlsafe(36)
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0

    with tempfile.TemporaryDirectory(prefix="casal-qa-postgres-") as directory:
        root = Path(directory).resolve()
        data = root / "data"
        pwfile = root / "init.pw"
        try:
            with open(os.open(pwfile, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="ascii") as f:
                f.write(password + "\n")
            subprocess.run([initdb, "-D", data, "-U", "casal_qa", "-A", "scram-sha-256",
                            "--encoding=UTF8", "--locale=C", "--pwfile=" + str(pwfile)],
                           stdout=subprocess.DEVNULL, check=True, creationflags=flags)
        finally:
            pwfile.unlink(missing_ok=True)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        ctl = [pg_ctl, "-D", data, "-w"]
        try:
            # Arquivo, e não pipe herdado pelo serviço do Windows.
            with (root / "start.log").open("w") as log:
                subprocess.run(ctl + ["-l", root / "server.log", "-o", f"-h 127.0.0.1 -p {port}", "start"],
                               stdin=subprocess.DEVNULL, stdout=log, stderr=log, check=True, creationflags=flags)
            with psycopg.connect(host="127.0.0.1", port=port, dbname="postgres", user="casal_qa",
                                 password=password, autocommit=True) as conn:
                version, location = conn.execute("select current_setting('server_version'), current_setting('data_directory')").fetchone()
                if Path(location).resolve() != data:
                    raise RuntimeError("O servidor conectado não é o cluster temporário.")
                print(f"PostgreSQL {version} em 127.0.0.1:{port}", flush=True)
                url = f"postgresql+psycopg://casal_qa:{password}@127.0.0.1:{port}/postgres"
                result = subprocess.run([sys.executable, "-m", "unittest", "-v", *args.modules],
                                        cwd=Path(__file__).resolve().parent, creationflags=flags,
                                        env={**os.environ, "HOUSE_TEST_POSTGRES_URL": url, "DATABASE_URL": url,
                                             "STORAGE_DIR": str(root / "media"), "JWT_SECRET": secrets.token_hex(32),
                                             "VAPID_PUBLIC_KEY": "", "VAPID_PRIVATE_KEY": "", "PYTHONIOENCODING":"utf-8"},
                                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8")
                print(result.stdout.replace(password, "[omitido]"))
                remaining = conn.execute("select datname from pg_database where not datistemplate and datname <> 'postgres'").fetchall()
                print(f"Bancos por caso restantes: {len(remaining)}")
                return result.returncode or int(bool(remaining))
        finally:
            if (data / "postmaster.pid").exists():
                subprocess.run(ctl + ["-m", "fast", "stop"], check=True, creationflags=flags)


if __name__ == "__main__":
    sys.exit(main())
