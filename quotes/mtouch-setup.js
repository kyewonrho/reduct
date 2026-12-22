'use strict'

// Register the copy before i18n.js takes its snapshot of the dictionaries.
Object.assign(window.redTranslations ||= {}, {
  '엠터치 연결 상태':['MTouch connection','MTouch 接続状況'],
  '가맹점 설정을 확인하고 있습니다.':['Checking merchant settings…','加盟店設定を確認しています。'],
  '엠터치 운영 키가 등록되어 있습니다. 이 화면에서는 키를 조회하거나 교체할 수 없습니다.':['Live MTouch keys are registered. You cannot view or replace them here.','MTouch の本番用キーは登録済みです。この画面でキーの表示や変更はできません。'],
  '주문번호와 결제 금액이 일치하고 카드 승인이 확인되면 자동으로 제조를 시작합니다.':['Production starts automatically once card approval is verified and the order number and amount match.','注文番号と決済金額が一致し、カード承認が確認されると自動で製造を開始します。'],
  '운영자 로그인과 연결 상태를 확인한 뒤 새로고침해 주세요.':['Check your operator sign-in and network connection, then refresh.','管理者のログイン状態と接続状況を確認し、再読み込みしてください。'],
  '운영 키를 등록하려면 HTTPS로 접속해 주세요.':['Connect over HTTPS to register live keys.','本番用キーの登録には HTTPS 接続が必要です。'],
  '엠터치 기술지원에 요청할 사항':['What to request from MTouch support','MTouch 技術サポートへの依頼事項'],
  '운영용 Public Key, API 조회용 PayKey, 서명용 LicenseKey를 발급받으세요.':['Request a live Public Key, a PayKey for API lookups and a LicenseKey for signing.','本番用 Public Key、API 照会用 PayKey、署名用 LicenseKey の発行を依頼してください。'],
  '수기결제창 KWON.pay(regular)와 결제 상태 조회 API를 활성화해 달라고 요청하세요.':['Ask MTouch to enable the KWON.pay (regular) hosted manual card payment form and the payment status API.','手入力決済画面 KWON.pay（regular）と決済状況照会 API の有効化を依頼してください。'],
  '승인 알림을 받을 주소로 아래 URL을 등록해 주세요.':['Register this URL for approval notifications.','承認通知の送信先として以下の URL を登録してください。'],
  '가맹점 운영 키':['Live merchant keys','加盟店の本番用キー'],
  '운영 키만 입력하세요. 등록 후에는 이 화면에서 변경할 수 없습니다.':['Use live keys only. You cannot change them here after registration.','本番用キーのみ入力してください。登録後、この画面では変更できません。'],
  '결제창 공개키':['Checkout public key','決済画面の公開鍵'],
  'pk_로 시작하는 Public Key':['Public Key starting with pk_','pk_ で始まる Public Key'],
  '결제 상태 조회용 PayKey':['PayKey for payment status','決済状況照会用 PayKey'],
  '공개키와 같은 키를 발급받았다면 비워 두세요.':['Leave blank if your PayKey is the same as your Public Key.','Public Key と同じキーの場合は空欄にしてください。'],
  '서명용 LicenseKey':['Signing LicenseKey','署名用 LicenseKey'],
  '서버에서만 사용하는 비밀키':['Private key for server use only','サーバー専用の秘密鍵'],
  '운영자 비밀번호 확인':['Confirm operator password','管理者パスワードの確認'],
  '등록 시 엠터치에 PayKey를 확인한 뒤 키를 암호화해 저장합니다. 실제 결제는 발생하지 않습니다.':['Registration checks the PayKey with MTouch and saves the keys encrypted. No payment is made.','登録時に MTouch で PayKey を確認し、各キーを暗号化して保存します。決済は発生しません。'],
  '운영 키를 등록하고 결제 승인 확인 후 자동으로 제조를 시작하는 데 동의합니다.':['I agree to register live keys and start production automatically after verified approval.','本番用キーを登録し、決済承認の確認後に自動で製造を開始することに同意します。'],
  '연결 확인 후 등록':['Verify and register','接続確認後に登録'],
  '엠터치 연결을 확인하고 있습니다.':['Checking the MTouch connection…','MTouch への接続を確認しています。'],
  '공개키는 pk_로 시작해야 합니다.':['The Public Key must start with pk_.','Public Key は pk_ で始まる必要があります。'],
  '각 키의 종류와 공백을 확인해 주세요.':['Check the key types and remove any spaces.','キーの種類と空白の有無を確認してください。'],
  '등록을 확인하지 못했습니다. 운영자 비밀번호, 운영 키와 엠터치 연결 상태를 확인해 주세요.':['Registration could not be confirmed. Check the operator password, live keys and MTouch connection.','登録を確認できませんでした。管理者パスワード、本番用キー、MTouch の接続状況を確認してください。']
})

const mtouchSetup=(()=>{
  const operator=()=>member?.admin===true&&member.operator===true
  const notice='주문번호와 결제 금액이 일치하고 카드 승인이 확인되면 자동으로 제조를 시작합니다.'
  const unavailable='운영자 로그인과 연결 상태를 확인한 뒤 새로고침해 주세요.'
  const failed='등록을 확인하지 못했습니다. 운영자 비밀번호, 운영 키와 엠터치 연결 상태를 확인해 주세요.'

  async function mount(element){
    if(!element)return
    element.replaceChildren()
    if(!operator())return
    element.innerHTML=`<div class="mail-heading"><h2>엠터치 연결 상태</h2></div>
      <div class="mail-setup vertical">
        <p id="mtouchSetupStatus" class="mail-note" tabindex="-1" role="status">가맹점 설정을 확인하고 있습니다.</p>
        <div></div>
      </div>`
    const status=element.querySelector('#mtouchSetupStatus')
    const slot=status.nextElementSibling
    const current=()=>status.isConnected&&operator()
    const error=text=>{
      status.className='error'
      status.textContent=text
      status.focus()
    }
    function registered(){
      status.className='mail-note'
      status.textContent='엠터치 운영 키가 등록되어 있습니다. 이 화면에서는 키를 조회하거나 교체할 수 없습니다.'
      slot.textContent=notice
    }
    if(!window.isSecureContext)return error('운영 키를 등록하려면 HTTPS로 접속해 주세요.')
    let configured
    try{configured=(await api('?mtouchSetup=1')).configured}
    catch{return error(unavailable)}
    if(!current())return
    if(configured===true)return registered()
    if(configured!==false)return error(unavailable)
    status.textContent='운영 키만 입력하세요. 등록 후에는 이 화면에서 변경할 수 없습니다.'
    slot.innerHTML=`<div class="vertical">
      <div>
        <h3>엠터치 기술지원에 요청할 사항</h3>
        <p translate="no">dev@mtouch.com</p>
        <ol class="mail-note">
          <li>운영용 Public Key, API 조회용 PayKey, 서명용 LicenseKey를 발급받으세요.</li>
          <li>수기결제창 KWON.pay(regular)와 결제 상태 조회 API를 활성화해 달라고 요청하세요.</li>
          <li>승인 알림을 받을 주소로 아래 URL을 등록해 주세요.<br><strong translate="no">https://reduct.co.kr/api/mtouch</strong></li>
        </ol>
      </div>
      <div class="mail-heading"><h2>가맹점 운영 키</h2></div>
      <form id="mtouchSetupForm" class="fields vertical" method="post" autocomplete="off">
        <label>결제창 공개키 <small>pk_로 시작하는 Public Key</small>
          <input type="password" id="mtouchPublicKey" autocomplete="off" required maxlength="512"></label>
        <label>결제 상태 조회용 PayKey <small>공개키와 같은 키를 발급받았다면 비워 두세요.</small>
          <input type="password" id="mtouchPayKey" autocomplete="off" maxlength="512"></label>
        <label>서명용 LicenseKey <small>서버에서만 사용하는 비밀키</small>
          <input type="password" id="mtouchLicenseKey" autocomplete="off" required maxlength="512"></label>
        <label>운영자 비밀번호 확인
          <input type="password" id="mtouchPassword" autocomplete="off" required maxlength="128"></label>
        <div class="mail-note"><p>등록 시 엠터치에 PayKey를 확인한 뒤 키를 암호화해 저장합니다. 실제 결제는 발생하지 않습니다.</p>
          <p>${notice}</p></div>
        <label class="check"><input type="checkbox" id="mtouchAgree" required>운영 키를 등록하고 결제 승인 확인 후 자동으로 제조를 시작하는 데 동의합니다.</label>
        <button id="mtouchSave" class="btn primary" type="submit">연결 확인 후 등록</button>
      </form>
    </div>`
    const form=slot.querySelector('form')
    const field=id=>form.querySelector('#mtouch'+id)
    const clear=()=>{
      for(const input of form.querySelectorAll('input[type=password]'))input.value=''
      field('Agree').checked=false
    }
    function submit(){
      const publicKey=field('PublicKey').value.trim()
      const payKey=field('PayKey').value.trim()||publicKey
      const licenseKey=field('LicenseKey').value.trim()
      if(!/^pk_\S+$/.test(publicKey)){
        error('공개키는 pk_로 시작해야 합니다.')
        field('PublicKey').focus()
        return
      }
      if(!licenseKey||/\s/.test(licenseKey+payKey)||licenseKey===publicKey||licenseKey===payKey){
        error('각 키의 종류와 공백을 확인해 주세요.')
        field('LicenseKey').focus()
        return
      }
      // No named fields, no query strings and no local persistence. Do not
      // render provider/server errors, which might contain credential material.
      const request=post({action:'mtouchSetup',password:field('Password').value,publicKey,payKey,licenseKey,agree:true})
      clear()
      return request
    }
    form.onsubmit=async event=>{
      event.preventDefault()
      if(!current()||form.inert||!field('Agree').checked||!form.reportValidity())return
      const request=submit()
      if(!request)return
      form.inert=true
      status.className='mail-note'
      status.textContent='엠터치 연결을 확인하고 있습니다.'
      try{
        if((await request)?.ok!==true)throw new Error()
        if(current())registered()
      }catch{
        if(!status.isConnected)return
        // A lost reply can still mean a committed registration. Check before
        // allowing another submission and fail closed if the status is unknown.
        let saved
        if(operator())try{saved=(await api('?mtouchSetup=1')).configured}catch{}
        if(!status.isConnected)return
        if(!operator()||typeof saved!=='boolean'){slot.replaceChildren();return error(unavailable)}
        if(saved)return registered()
        form.inert=false
        error(failed)
      }
    }
  }
  addEventListener('pagehide',()=>document.getElementById('mtouchSetupForm')?.reset())
  return Object.freeze({mount})
})()
