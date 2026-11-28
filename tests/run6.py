from playwright.sync_api import sync_playwright
import json, datetime
STUB=open('/home/claude/test/stub.js').read()
FACE=open('/home/claude/test/face.jpg','rb').read()
fails=[]
def check(c,m):
    print(('OK  ' if c else 'FAIL ')+m)
    if not c: fails.append(m)
A='11111111-1111-1111-1111-111111111111'; M='22222222-2222-2222-2222-222222222222'; LID='aaaaaaaa-0000-0000-0000-000000000001'
prof=lambda i,n:{'id':i,'display_name':n,'avatar_url':None,'city_id':4,'bio':'','skills':[],'offering':'','seeking':'','rating_avg':0,'rating_count':0,'created_at':'2026-11-01T10:00:00Z'}
DB={'profiles':[prof(A,'Анна'),prof(M,'Mart')],'listing_images':[],'favorites':[],'files':{},'conversations':[],'messages':[],'reviews':[],'reports':[],
 'profile_contacts':[{'id':A,'phone':'+372 5555 1234','whatsapp':None,'telegram':'@anna_ee'}],
 'listings':[{'id':LID,'user_id':A,'type':'offer','title':'Укладка плитки','description':'Аккуратно','category_id':1,'city_id':4,'price_type':'from','price':25,'exchange_ok':True,'remote_ok':False,
   'deadline':None,'status':'active','moderation_note':None,'views_count':0,'pinned_until':None,'created_at':'2026-11-27T10:00:00Z'}]}
USERS={'anna@test.ee':{'id':A,'pw':'password1','confirmed':True,'lang':'ru','role':'admin'},'mart@x.ee':{'id':M,'pw':'password2','confirmed':True,'lang':'ru','role':'user'}}
with sync_playwright() as p:
    b=p.chromium.launch()
    ctx=b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, locale='ru-RU')
    ctx.route('**/supabase-js*/**', lambda r: r.fulfill(body=STUB, content_type='application/javascript'))
    ctx.route('**/fonts.g*/**', lambda r: r.abort())
    ctx.route('**/storage/v1/object/public/**', lambda r: r.fulfill(body=FACE, content_type='image/jpeg'))
    ctx.route('**/tfjs@*/**', lambda r: r.fulfill(body=open('/home/claude/test/fake_tf.js').read(), content_type='application/javascript'))
    ctx.route('**/nsfwjs@*/**', lambda r: r.fulfill(body=open('/home/claude/test/fake_nsfw.js').read(), content_type='application/javascript'))
    errs=[]; pg=ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
    base='http://localhost:8765/'; W=pg.wait_for_selector
    pg.goto(base+'#login'); W('#email')
    pg.evaluate(f"localStorage.setItem('stub_db', {json.dumps(json.dumps(DB))}); localStorage.setItem('stub_users', {json.dumps(json.dumps(USERS))})")
    def login(email,pw):
        pg.goto(base+'#login'); W('#password'); pg.fill('#email',email); pg.fill('#password',pw); pg.click('button[type=submit]'); W('.hero')
    def logout():
        pg.goto(base+'#me'); W('#logout'); pg.click('#logout'); W('.hero')
    # ---- гость ----
    pg.goto(base+'#l/'+LID); W('.ltitle-big')
    check(pg.is_visible('text=Войдите, чтобы написать') and not pg.is_visible('#write') and pg.inner_text('#contacts')=='','гость видит объявление, но без «Написать» и контактов')
    check('МОГУ только знакомит людей' in pg.inner_text('.page'),'гостю видно предупреждение об ответственности')
    pg.goto(base+'#register'); W('#name'); pg.click('a[href="#terms"]'); W('.terms')
    check('Ответственность' in pg.inner_text('.terms') and 'на свой риск' in pg.inner_text('.terms'),'правила открываются из регистрации (гостю)')
    pg.click('.mini [data-lang=et]'); W('text=Teenuse reeglid'); check('Vastutus' in pg.inner_text('.terms'),'правила на эстонском'); pg.click('.mini [data-lang=ru]')
    # ---- Март ----
    login('mart@x.ee','password2')
    check('Сообщения' in pg.inner_text('.tabbar') and pg.is_hidden('[data-unread]'),'меню «Сообщения», непрочитанных нет')
    pg.click('.tabbar a[href="#new"]'); W('.choose'); check(pg.eval_on_selector_all('.choose a','e=>e.length')==2,'«Создать» — выбор «Предложить / Мне нужно»')
    # отзыв без переписки
    pg.goto(base+'#u/'+A); W('#revbtn'); pg.click('#revbtn'); W('form.review')
    pg.click('form.review [type=submit]'); check('Поставьте оценку' in pg.inner_text('form.review'),'отзыв без оценки нельзя')
    pg.click('[data-star="5"]'); pg.click('form.review [type=submit]'); W('form.review .flash')
    check('только после переписки' in pg.inner_text('form.review'),'отзыв без переписки нельзя')
    check('+372 5555 1234' in pg.inner_text('#contacts') and '@anna_ee' in pg.inner_text('#contacts'),'вошедший видит контакты в профиле')
    check(pg.get_attribute('#contacts a[href^="tel:"]','href')=='tel:+37255551234' and pg.get_attribute('#contacts a[href^="https://t.me"]','href')=='https://t.me/anna_ee','кнопки звонка и Telegram')
    # написать
    pg.goto(base+'#l/'+LID); W('#write'); pg.wait_for_function("document.querySelector('#contacts').innerText.length>0")
    check('Telegram' in pg.inner_text('#contacts'),'контакты на объявлении')
    check('МОГУ только знакомит людей' in pg.inner_text('.page'),'предупреждение об ответственности на объявлении')
    pg.click('#write'); W('.composer')
    check('Укладка плитки' in pg.inner_text('.chat-about') and 'Анна' in pg.inner_text('.chat-who'),'чат по объявлению с Анной')
    check('первое сообщение' in pg.inner_text('#msgs'),'пустой чат — подсказка')
    pg.fill('#body','   '); pg.click('.send'); check(pg.eval_on_selector_all('.msg','e=>e.length')==0,'пустое сообщение не отправляется')
    pg.fill('#body','Здравствуйте! Сколько стоит ванная 4 м²?'); pg.click('.send'); W('.msg.me')
    pg.wait_for_timeout(200)
    check(pg.eval_on_selector_all('.msg.me','e=>e.length')==1 and pg.input_value('#body')=='','сообщение отправлено, поле очищено (без дублей от живого канала)')
    check(pg.inner_text('.msg.me .tick')=='✓','отправлено ✓')
    conv=pg.evaluate("location.hash.split('/')[1]")
    # входящее в открытом чате
    pg.evaluate(f"window.__stubIncoming('{conv}','{A}','Около 120 €, могу в субботу')"); W('.msg.them')
    check('120 €' in pg.inner_text('.msg.them') and not pg.is_visible('.toast'),'входящее появляется сразу, без всплывашки')
    pg.screenshot(path='c2_chat.png')
    # список диалогов
    pg.click('[data-back]'); W('.ltitle-big'); check(True,'«Назад» из чата возвращает туда, откуда пришёл (объявление)')
    pg.click('.tabbar a[href="#chats"]'); W('.chatlist')
    check('Анна' in pg.inner_text('.chatlist') and 'Укладка плитки' in pg.inner_text('.chatlist') and '120 €' in pg.inner_text('.chatlist'),'список диалогов: имя, объявление, последнее сообщение')
    check(pg.eval_on_selector_all('.chatlist .cl-n','e=>e.length')==0,'прочитанное — без счётчика')
    check(pg.evaluate('window.__removedChannels')>=1,'уход из чата закрывает подписку')
    # входящее вне чата
    pg.goto(base+'#home'); W('.hero')
    pg.evaluate(f"window.__stubIncoming('{conv}','{A}','Напишите адрес')"); W('.toast')
    check('Напишите адрес' in pg.inner_text('.toast'),'всплывающее уведомление о новом сообщении')
    pg.wait_for_function("!document.querySelector('[data-unread]').hidden")
    check(pg.inner_text('[data-unread]')=='1','значок непрочитанных в меню: 1')
    pg.screenshot(path='c3_toast.png')
    pg.click('.tabbar a[href="#chats"]'); W('.chatlist .cl-n'); check(pg.inner_text('.cl-n')=='1','в списке — счётчик 1')
    pg.screenshot(path='c1_list.png')
    pg.click('.chatlist a'); W('.msg.them >> nth=1'); pg.wait_for_function("document.querySelector('[data-unread]')===null || document.querySelector('[data-unread]').hidden || true")
    pg.goto(base+'#home'); W('.hero'); pg.wait_for_timeout(300)
    check(pg.is_hidden('[data-unread]'),'после прочтения значок исчез')
    # жалоба на пользователя из чата
    pg.goto(base+'#chat/'+conv); W('#more'); pg.click('#more'); pg.click('#rep'); W('form.report')
    pg.select_option('form.report select','spam'); pg.fill('form.report textarea','Рассылает рекламу'); pg.click('form.report [type=submit]'); W('text=Жалоба отправлена')
    r=pg.evaluate('window.__report'); check(r['target_user_id']==A and r['reason']=='spam' and r['details']=='Рассылает рекламу','жалоба на пользователя из чата')
    # жалоба на объявление
    pg.goto(base+'#l/'+LID); W('#rep'); pg.click('#rep'); pg.select_option('form.report select','fraud'); pg.click('form.report [type=submit]'); W('text=Жалоба отправлена')
    r=pg.evaluate('window.__report'); check(r['listing_id']==LID and r['reason']=='fraud','жалоба на объявление')
    # отзыв после переписки
    pg.goto(base+'#u/'+A); W('#revbtn'); pg.click('#revbtn'); pg.click('[data-star="4"]'); pg.fill('form.review textarea','Быстро ответила, всё понятно'); pg.click('form.review [type=submit]')
    W('text=Отзыв сохранён'); check('Быстро ответила' in pg.inner_text('.reviews') and '★ 4.0' in pg.inner_text('.prating'),'отзыв сохранён, рейтинг 4.0')
    check(pg.inner_text('#revbtn')=='Изменить мой отзыв','кнопка «Изменить мой отзыв»')
    pg.click('#revbtn'); W('form.review'); check(pg.input_value('form.review textarea')=='Быстро ответила, всё понятно','форма отзыва заполнена прежним текстом')
    pg.screenshot(path='c4_profile.png', full_page=True)
    # контакты в своём профиле
    pg.goto(base+'#edit'); W('#c_phone')
    check('только в чате' in pg.inner_text('.contacts-edit'),'подсказка: контакты необязательны')
    pg.fill('#c_phone','позвони'); pg.click('#f [type=submit]'); W('.flash.err'); check('номер телефона' in pg.inner_text('.flash.err'),'неверный телефон — понятная ошибка')
    pg.fill('#c_phone','+372 5123 4567'); pg.fill('#c_tg','mart_ee'); pg.click('#f [type=submit]'); W('text=Профиль сохранён')
    c=pg.evaluate('window.__contacts'); check(c['phone']=='+372 5123 4567' and c['telegram']=='@mart_ee','контакты сохранены (@ добавлен сам)')
    pg.goto(base+'#edit'); W('#c_phone'); pg.fill('#c_phone',''); pg.fill('#c_tg',''); pg.click('#f [type=submit]'); W('text=Профиль сохранён')
    check(pg.evaluate('window.__contacts') is None,'все контакты стёрты — запись удалена (только чат)')
    # автопроверка фото
    pg.goto(base+'#edit'); W('#photo', state='attached'); pg.evaluate("window.__nsfwNext='porn'")
    pg.set_input_files('#photo','/home/claude/test/face.jpg'); W('text=нельзя опубликовать')
    check(not pg.is_visible('#ava img'),'откровенное фото не стало аватаркой')
    pg.goto(base+'#new/offer'); W('#pin', state='attached'); pg.set_input_files('#pin',['/home/claude/test/p1.jpg']); W('text=нельзя опубликовать')
    check(pg.eval_on_selector_all('#photos .ph img','e=>e.length')==0,'откровенное фото не добавлено в объявление')
    pg.evaluate("window.__nsfwNext=null"); pg.set_input_files('#pin',['/home/claude/test/p1.jpg']); pg.wait_for_function("document.querySelectorAll('#photos .ph img').length===1")
    check(True,'обычное фото добавляется')
    # фильтр слов (сервер вернёт ошибку — эмулируем сообщение)
    # блокировка собеседника
    logout(); login('anna@test.ee','password1')
    pg.goto(base+'#chat/'+conv); W('.msg.me'); pg.wait_for_timeout(300)
    check(pg.eval_on_selector_all('.msg.me .tick','e=>e.length')==2,'у Анны её сообщения с галочками')
    pg.goto(base+'#me'); W('#modtest'); pg.click('#modtest'); W('#modres .flash'); check('работает' in pg.inner_text('#modres'),'админ: проверка автомодерации')
    logout()
    pg.evaluate("""(()=>{const u=JSON.parse(localStorage.getItem('stub_users')); u['anna@test.ee'].blocked=true; localStorage.setItem('stub_users',JSON.stringify(u))})()""")
    login('mart@x.ee','password2'); pg.goto(base+'#u/'+A); pg.wait_for_timeout(500)
    pg.goto(base+'#l/'+LID); W('#write'); pg.click('#write'); W('.flash.err'); check('недоступен' in pg.inner_text('.flash.err'),'написать заблокированному нельзя')
    # узкий экран
    pg.evaluate("""(()=>{const u=JSON.parse(localStorage.getItem('stub_users')); u['anna@test.ee'].blocked=false; localStorage.setItem('stub_users',JSON.stringify(u))})()""")
    pg.set_viewport_size({'width':320,'height':640})
    for r in ['#chats','#chat/'+conv,'#new','#terms']:
        pg.goto(base+r); pg.wait_for_timeout(500)
        check(pg.evaluate('document.documentElement.scrollWidth<=320'),'320px без горизонтальной прокрутки: '+r.split('/')[0])
    pg.goto(base+'#chat/'+conv); W('.composer'); check(pg.is_visible('.composer') and pg.is_visible('.send'),'320px: поле ввода и кнопка видны')
    pg.emulate_media(color_scheme='dark'); pg.set_viewport_size({'width':390,'height':844}); pg.goto(base+'#chat/'+conv); W('.msg'); pg.screenshot(path='c5_dark.png')
    check(not errs,'нет ошибок JavaScript '+str(errs))
    b.close()
print('ИТОГ:', 'ВСЁ ПРОЙДЕНО' if not fails else f'{len(fails)} ошибок: {fails}')
