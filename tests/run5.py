from playwright.sync_api import sync_playwright
import json, datetime
STUB=open('/home/claude/test/stub.js').read()
FACE=open('/home/claude/test/face.jpg','rb').read()
fails=[]
def check(c,m):
    print(('OK  ' if c else 'FAIL ')+m)
    if not c: fails.append(m)
A='11111111-1111-1111-1111-111111111111'; M='22222222-2222-2222-2222-222222222222'
def L(i,uid,typ,title,cat,city,pt,price,ex=False,rem=False,days=0,desc=''):
    return {'id':f'aaaaaaaa-0000-0000-0000-00000000000{i}','user_id':uid,'type':typ,'title':title,'description':desc,'category_id':cat,'city_id':city,
            'price_type':pt,'price':price,'exchange_ok':ex,'remote_ok':rem,'deadline':None,'status':'active','moderation_note':None,'views_count':0,'pinned_until':None,
            'created_at':(datetime.datetime(2026,11,28,9,0)-datetime.timedelta(days=days)).isoformat()+'Z'}
prof=lambda i,n,sk=[]:{'id':i,'display_name':n,'avatar_url':None,'city_id':None,'bio':'','skills':sk,'offering':'','seeking':'','rating_avg':0,'rating_count':0,'created_at':'2026-11-01T10:00:00Z'}
DB={'profiles':[prof(A,'Анна',['покраска']),prof(M,'Mart')],'listing_images':[],'favorites':[],'files':{},
 'listings':[L(1,A,'offer','Укладка плитки в ванной',1,4,'from',25,ex=True,days=1,desc='Аккуратно, свой инструмент'),
             L(2,A,'request','Нужен репетитор эстонского',4,4,'fixed',15,days=2),
             L(3,M,'offer','Eesti keele tunnid',4,2,'free',None,ex=True,rem=True,days=3),
             L(4,M,'offer','Сайт под ключ',1,1,'from',300,days=4),
             L(5,M,'offer','Маникюр на дому',1,6,'fixed',20,days=5)]}
USERS={'anna@test.ee':{'id':A,'pw':'password1','confirmed':True,'lang':'ru','role':'admin'},'mart@x.ee':{'id':M,'pw':'password2','confirmed':True,'lang':'ru','role':'user'}}
with sync_playwright() as p:
    b=p.chromium.launch()
    ctx=b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, locale='ru-RU')
    ctx.route('**/supabase-js*/**', lambda r: r.fulfill(body=STUB, content_type='application/javascript'))
    ctx.route('**/fonts.g*/**', lambda r: r.abort())
    ctx.route('**/tfjs@*/**', lambda r: r.fulfill(body=open('/home/claude/test/fake_tf.js').read(), content_type='application/javascript'))
    ctx.route('**/nsfwjs@*/**', lambda r: r.fulfill(body=open('/home/claude/test/fake_nsfw.js').read(), content_type='application/javascript'))
    ctx.route('**/storage/v1/object/public/**', lambda r: r.fulfill(body=FACE, content_type='image/jpeg'))
    errs=[]; pg=ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
    base='http://localhost:8765/'; W=pg.wait_for_selector
    pg.goto(base+'#login'); W('#email')
    pg.evaluate(f"localStorage.setItem('stub_db', {json.dumps(json.dumps(DB))}); localStorage.setItem('stub_users', {json.dumps(json.dumps(USERS))})")
    def login(email,pw):
        pg.goto(base+'#login'); W('#password'); pg.fill('#email',email); pg.fill('#password',pw); pg.click('button[type=submit]'); W('.hero')
    def titles(): return pg.eval_on_selector_all('#res .ltitle','e=>e.map(x=>x.textContent)')
    def wait_res(): pg.wait_for_function("document.querySelector('#res') && !document.querySelector('#res').innerText.includes('Загрузка')"); pg.wait_for_timeout(150)
    login('mart@x.ee','password2')
    check(pg.eval_on_selector_all('.tabbar a','e=>e.length')==5 and 'Найти' in pg.inner_text('.tabbar') and 'Сообщения' in pg.inner_text('.tabbar'),'в меню 5 пунктов: есть «Найти» и «Сообщения»')
    check(pg.eval_on_selector_all('#cats a','e=>e.length')==2,'на главной — категории')
    # поиск
    pg.click('.tabbar a[href="#find"]'); W('#q'); wait_res()
    check(len(titles())==5,'без фильтров — все 5 объявлений')
    pg.fill('#q','плитку'); pg.wait_for_timeout(500); wait_res()
    check(titles()==['Укладка плитки в ванной'],'«плитку» находит «плитки» (окончания)')
    check(pg.evaluate('window.__lastSearch')['p_sort']=='relevance','при поиске по словам — сортировка по совпадению')
    pg.fill('#q','покраска'); pg.wait_for_timeout(500); wait_res()
    check(titles()==['Укладка плитки в ванной'],'поиск по навыкам автора (только «Предлагаю»)')
    pg.fill('#q','балет'); pg.wait_for_timeout(500); wait_res()
    check('Ничего не нашлось' in pg.inner_text('#res') and pg.is_visible('text=Опубликовать «Мне нужно»'),'ничего не нашлось — предложение опубликовать запрос')
    pg.screenshot(path='s3_empty.png')
    check(pg.is_visible('#reset'),'есть «Сбросить»'); pg.click('#reset'); wait_res(); check(len(titles())==5 and pg.input_value('#q')=='','сброс возвращает всё')
    # тип
    pg.click('[data-type=request]'); wait_res(); check(titles()==['Нужен репетитор эстонского'],'тип «Ищут»')
    pg.click('[data-type=all]'); wait_res()
    # категории
    pg.click('#cats [data-cat="4"]'); wait_res(); check(sorted(titles())==sorted(['Нужен репетитор эстонского','Eesti keele tunnid']),'категория «Обучение»')
    pg.click('#cats [data-cat=""]'); wait_res()
    # фильтры
    pg.click('#fbtn'); W('#fcity')
    pg.select_option('#fcity','4'); pg.click('#fapply'); wait_res()
    check(sorted(titles())==sorted(['Укладка плитки в ванной','Нужен репетитор эстонского','Eesti keele tunnid','Сайт под ключ']),'город Нарва: свои + «Вся Эстония» + удалённо')
    check('· 1' in pg.inner_text('#fbtn'),'на кнопке «Фильтры» счётчик активных')
    pg.click('#fbtn'); pg.select_option('#fcity',''); pg.check('#ffree'); pg.click('#fapply'); wait_res()
    check(titles()==['Eesti keele tunnid'],'только бесплатно')
    pg.click('#fbtn'); pg.uncheck('#ffree'); pg.check('#fex'); pg.click('#fapply'); wait_res()
    check(sorted(titles())==sorted(['Укладка плитки в ванной','Eesti keele tunnid']),'возможен обмен')
    pg.click('#fbtn'); pg.uncheck('#fex'); pg.check('#frem'); pg.click('#fapply'); wait_res()
    check(titles()==['Eesti keele tunnid'],'удалённо / онлайн')
    pg.click('#fbtn'); pg.uncheck('#frem'); pg.fill('#fmin','100'); pg.fill('#fmax','10'); pg.click('#fapply'); wait_res()
    check(pg.evaluate('window.__lastSearch')['p_price_min']==10 and pg.evaluate('window.__lastSearch')['p_price_max']==100,'«от» больше «до» — меняются местами')
    check(sorted(titles())==sorted(['Укладка плитки в ванной','Нужен репетитор эстонского','Маникюр на дому']),'цена от 10 до 100 € (бесплатные при «от 10» не попадают)')
    pg.click('#fbtn'); pg.fill('#fmin',''); pg.fill('#fmax','30'); pg.click('#fapply'); wait_res()
    check('Eesti keele tunnid' in titles() and 'Сайт под ключ' not in titles(),'«до 30 €» включает бесплатные')
    pg.click('#fbtn'); pg.fill('#fmin',''); pg.fill('#fmax',''); pg.select_option('#fsort','price_desc'); pg.click('#fapply'); wait_res()
    check(titles()[0]=='Сайт под ключ','сортировка: сначала дороже')
    pg.click('#fbtn'); pg.select_option('#fsort','price_asc'); pg.click('#fapply'); wait_res()
    check(titles()[0]=='Eesti keele tunnid','сортировка: сначала дешевле')
    pg.screenshot(path='s2_filters.png', full_page=True)
    pg.click('#fbtn'); W('#fcity'); pg.screenshot(path='s1_panel.png')
    pg.click('#fapply')
    # состояние сохраняется
    pg.click('.tabbar a[href="#home"]'); W('.hero'); pg.click('.tabbar a[href="#find"]'); wait_res()
    check(titles()[0]=='Eesti keele tunnid','фильтры сохраняются при переходе по меню')
    pg.click('#reset'); wait_res()
    # категория с главной
    pg.click('.tabbar a[href="#home"]'); W('#cats a'); pg.click('#cats a[href="#find/4"]'); wait_res()
    check(pg.get_attribute('#cats [data-cat="4"]','aria-pressed')=='true' and len(titles())==2,'категория с главной открывает поиск с фильтром')
    check(pg.evaluate('location.hash')=='#find','адрес очищен от параметра')
    # быстрый уход во время набора — без ошибок
    pg.type('#q','абв'); pg.click('.tabbar a[href="#home"]'); W('.hero'); pg.wait_for_timeout(600)
    pg.click('.tabbar a[href="#find"]'); wait_res(); pg.click('#reset'); wait_res(); pg.click('#cats [data-cat="4"]'); wait_res()
    # язык
    pg.click('.mini [data-lang=et]'); wait_res(); check('Filtrid' in pg.inner_text('#fbtn') and len(titles())==2,'на эстонском, фильтр сохранился')
    pg.click('.mini [data-lang=ru]'); wait_res()
    # закрепление: Март не видит панель
    pg.goto(base+'#l/aaaaaaaa-0000-0000-0000-000000000005'); W('.ltitle-big'); check(not pg.is_visible('.pinbox'),'обычный пользователь не видит закрепление')
    # админ
    pg.goto(base+'#me'); W('#logout'); pg.click('#logout'); W('.hero')
    login('anna@test.ee','password1')
    pg.goto(base+'#l/aaaaaaaa-0000-0000-0000-000000000005'); W('.pinbox')
    check(True,'админ видит панель закрепления'); pg.click('[data-pin="7"]'); W('text=Объявление закреплено')
    check('Закреплено' in pg.inner_text('.lmeta') and 'Закреплено до' in pg.inner_text('.pinbox'),'закреплено на 7 дней — значок и срок')
    pg.screenshot(path='s4_pin.png', full_page=True)
    pg.click('.tabbar a[href="#home"]'); W('.lcard')
    first=pg.inner_text('#feed .lcard >> nth=0')
    check('Маникюр' in first and 'Закреплено' in first,'закреплённое — первым в ленте, со значком')
    check(pg.get_attribute('#feed .lcard >> nth=0','class').endswith('pinned'),'карточка выделена рамкой')
    pg.screenshot(path='s5_home_pinned.png', full_page=True)
    pg.click('.tabbar a[href="#find"]'); wait_res()
    if pg.is_visible('#reset'): pg.click('#reset'); wait_res()
    check(titles()[0]=='Маникюр на дому','и первым в поиске')
    pg.fill('#q','плитка'); pg.wait_for_timeout(500); wait_res(); check(titles()==['Укладка плитки в ванной'],'в чужой поиск закреплённое не подмешивается')
    pg.click('#reset'); wait_res()
    pg.goto(base+'#l/aaaaaaaa-0000-0000-0000-000000000005'); W('[data-pin=off]'); pg.click('[data-pin=off]'); W('text=Закрепление снято')
    check('Закреплено' not in pg.inner_text('.lmeta'),'снять закрепление')
    pg.click('[data-pin="36500"]'); W('text=Объявление закреплено'); check('бессрочно' in pg.inner_text('.pinbox'),'бессрочное закрепление')
    # автор не может закрепить сам (Март — автор, через правку)
    pg.goto(base+'#me'); W('#logout'); pg.click('#logout'); W('.hero'); login('mart@x.ee','password2')
    pg.goto(base+'#ledit/aaaaaaaa-0000-0000-0000-000000000004'); W('#title'); pg.click('button[type=submit]'); W('text=Изменения сохранены')
    check('Закреплено' not in pg.inner_text('.lmeta'),'автор не закрепит своё объявление правкой')
    # узкий экран
    pg.set_viewport_size({'width':320,'height':700})
    for r in ['#find','#home']:
        pg.goto(base+r); pg.wait_for_timeout(500)
        check(pg.evaluate('document.documentElement.scrollWidth<=320'),'320px без горизонтальной прокрутки: '+r)
    pg.goto(base+'#find'); pg.wait_for_timeout(300); pg.click('#fbtn'); pg.wait_for_timeout(200)
    check(pg.evaluate('document.documentElement.scrollWidth<=320'),'320px: панель фильтров')
    check(not errs,'нет ошибок JavaScript '+str(errs))
    b.close()
print('ИТОГ:', 'ВСЁ ПРОЙДЕНО' if not fails else f'{len(fails)} ошибок: {fails}')
