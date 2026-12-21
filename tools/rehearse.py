"""只读取 V2 测试库，恢复到本机一次性数据库并核对。"""
import hashlib
from pathlib import Path
import subprocess
import os
import uuid

os.umask(0o077)
source = 'admin_v2_test'
target = 'admin_v2_rehearsal_' + uuid.uuid4().hex
folder = Path('.local') / target
folder.mkdir(parents=True)
snapshot = folder / 'snapshot.sql'
options = ['--no-defaults', '--protocol=socket', '-uroot']

def sql(statement, database=None):
    command = ['mysql', *options, '--batch', '--skip-column-names']
    if database:
        command.append(database)
    return subprocess.check_output([*command, '-e', statement], text=True).strip()

def checksum(database):
    tables = sql('SHOW TABLES', database).splitlines()
    names = ','.join('`' + table.replace('`','``') + '`' for table in tables)
    checks = sql('CHECKSUM TABLE ' + names + ' EXTENDED', database)
    assert 'NULL' not in checks
    return checks.replace(database + '.', '')

with snapshot.open('xb') as stream:
    subprocess.run(['mysqldump', *options, '--single-transaction', '--quick', '--hex-blob',
                    '--no-tablespaces', '--set-gtid-purged=OFF', source], stdout=stream, check=True)
digest = hashlib.sha256(snapshot.read_bytes()).hexdigest()
(folder / 'snapshot.sha256').write_text(digest + '  snapshot.sql\n')
sql('CREATE DATABASE ' + target + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci')
try:
    with snapshot.open('rb') as stream:
        subprocess.run(['mysql', *options, target], stdin=stream, check=True)
    original = checksum(source)
    assert original == checksum(target), '表校验值不一致，请确认测试期间无其他写入'
    ledger = """SELECT COUNT(*) FROM wallets w LEFT JOIN
        (SELECT app_id,user_id,currency,SUM(amount) amount FROM wallet_transactions
         GROUP BY app_id,user_id,currency) l
        ON w.app_id=l.app_id AND w.user_id=l.user_id AND w.currency=l.currency
        WHERE w.balance<>COALESCE(l.amount,0)"""
    assert sql(ledger, target) == '0'
    assert sql('SELECT COUNT(*) FROM MediaBlob WHERE SHA2(data,256)<>hash',target)=='0'
    assert sql('SELECT COUNT(*) FROM wallets',target)!='0'
    sql('START TRANSACTION; UPDATE wallets SET balance=balance+1; ROLLBACK',target)
    assert checksum(target)==original
    print('已恢复并验证',len(original.splitlines()),'张表，余额及媒体校验通过，回滚后校验一致',snapshot)
finally:
    sql('DROP DATABASE ' + target)
