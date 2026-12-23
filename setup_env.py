from getpass import getpass
from pathlib import Path
import os
from secrets import token_hex
from werkzeug.security import generate_password_hash

def main():
    password=getpass('Choose a workspace password (at least 12 characters): ')
    if len(password)<12 or password!=password.strip() or password!=getpass('Confirm password: '):
        raise SystemExit('Passwords did not match, were too short, or contained edge whitespace.')
    example=Path('.env.example').read_text()
    config=example.replace('SECRET_KEY=\n',f'SECRET_KEY={token_hex(32)}\n').replace('PASSWORD_HASH=\n',f"PASSWORD_HASH='{generate_password_hash(password)}'\n")
    try:
        with os.fdopen(os.open('.env',os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'w') as f: f.write(config)
    except FileExistsError: raise SystemExit('Existing .env was not changed.')
    print('Created private .env. Add your provider keys before running CAZORLA.')

if __name__=='__main__': main()
