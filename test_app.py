import io, json, os, re, tempfile, unittest
from unittest.mock import patch
import httpx
from contextlib import nullcontext
from docx import Document
from werkzeug.security import generate_password_hash
from app import create_app

class Workspace(unittest.TestCase):
    def setUp(self):
        d=tempfile.TemporaryDirectory(); self.addCleanup(d.cleanup)
        env=patch.dict(os.environ,{'AI_API_KEY':'test','AI_MODELS':'test','BRAVE_API_KEY':'test'});env.start();self.addCleanup(env.stop)
        self.app=create_app({'TESTING':True,'SECRET_KEY':'x'*48,'PASSWORD_HASH':generate_password_hash('test pass',method='scrypt:1024:8:1'),'DB':d.name+'/db','SESSION_COOKIE_SECURE':False})
        self.c=self.app.test_client(); self.headers={}
    def csrf(self): self.headers={'X-CSRF':re.search(rb'name="csrf" content="([a-f0-9]+)',self.c.get('/').data)[1].decode()}
    def login(self):
        self.csrf(); self.assertEqual(self.post('login',{'password':'test pass'}).status_code,200);self.csrf()
    def post(self,path,data): return self.c.post('/api/'+path,json=data,headers=self.headers)
    def mock_stream(self,ok=True):
        text='data: {"choices":[{"delta":{"content":"Test output"}}]}\n\n'+('data: [DONE]\n\n' if ok else '')
        r=httpx.Response(200,text=text,request=httpx.Request('POST','https://example.com'))
        return patch('app.httpx.stream',return_value=nullcontext(r))
    def test_auth_and_csrf(self):
        self.assertEqual(self.c.get('/api/chats').status_code,401)
        self.assertEqual(self.post('login',{'password':'test pass'}).status_code,403)
        self.login();self.assertEqual(self.post('logout',{}).status_code,200)
        self.assertEqual(self.c.get('/api/memory').status_code,401)
    def test_memory_and_backup(self):
        self.login(); m=self.post('memory',{'text':'Preferred tea'}).json['id']; url=f'/api/memory/{m}'
        self.assertEqual(self.c.put(url,json={'text':'Preferred coffee'},headers=self.headers).status_code,200)
        self.assertEqual(self.c.get('/api/memory').json[0]['text'],'Preferred coffee')
        self.c.delete(url,headers=self.headers);self.assertEqual(self.c.get('/api/memory').json,[])
        with patch.dict(os.environ,{'BACKUP_PATH':self.app.config['DB']+'.backup'}):
            self.assertEqual(self.app.test_cli_runner().invoke(args=['backup']).exit_code,0)
            self.assertNotEqual(self.app.test_cli_runner().invoke(args=['backup']).exit_code,0)
    def test_stream_edit_and_incomplete(self):
        self.login();self.post('memory',{'text':'Tea preference: jasmine'});cid=self.post('chats',{}).json['id']; path=f'chats/{cid}/generate'
        with self.mock_stream() as provider:
            events=[json.loads(line) for line in self.post(path,{'text':'What tea?', 'model':'test'}).data.splitlines()]
            self.assertIn('jasmine',provider.call_args.kwargs['json']['messages'][0]['content'])
        self.assertEqual(events[-1],{'done':True}); self.assertEqual(len(self.c.get('/api/chats?q=Test+output').json),1)
        with self.mock_stream(False):
            result=self.post(path,{'text':'Different', 'model':'test','edit':events[0]['user']}).data
        self.assertIn(b'error',result);self.assertEqual([x['text'] for x in self.c.get(f'/api/chats/{cid}').json],['Different'])
    def test_documents(self):
        self.login();d=Document();d.add_paragraph('Quarterly revenue.');b=io.BytesIO();d.save(b);b.seek(0)
        self.assertEqual(self.c.post('/api/docs',data={'file':(b,'report.docx')},headers=self.headers).status_code,200)
        self.assertEqual(self.c.post('/api/docs',data={'file':(io.BytesIO(b'bad'),'evil.pdf')},headers=self.headers).status_code,400)
        self.assertEqual(Document(io.BytesIO(self.post('export',{'text':'Exported text'}).data)).paragraphs[0].text,'Exported text')
    def test_agent_approval_and_search(self):
        self.login()
        with self.mock_stream(): tid=self.post('tasks',{'goal':'Plan a garden'}).json['id']
        self.assertEqual(self.post(f'tasks/{tid}/run',{}).status_code,403)
        response=httpx.Response(200,json={'web':{'results':[{'title':'Garden','url':'https://example.com','description':'Example'}]}},request=httpx.Request('GET','https://example.com'))
        with self.mock_stream(),patch('app.httpx.get',return_value=response) as search:
            self.assertEqual(self.post(f'tasks/{tid}/run',{'approved':True,'search':True}).status_code,200);search.assert_called_once()
        t=self.c.get('/api/tasks').json[0];self.assertEqual(t['status'],'completed');self.assertIn('https://example.com',t['result'])
    def test_login_limit(self):
        self.csrf()
        for _ in range(6): self.assertEqual(self.post('login',{'password':'wrong'}).status_code,401)
        self.assertEqual(self.post('login',{'password':'wrong'}).status_code,429)

if __name__=='__main__': unittest.main()
