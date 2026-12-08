use std::cell::RefCell;
use std::fmt::{Display, Write};
use std::rc::Rc;

use sha2::{Digest, Sha256};
use vodozemac::olm::{
    Account, AccountPickle, OlmMessage, PreKeyMessage, Session, SessionConfig, SessionPickle,
};
use vodozemac::{Curve25519PublicKey, Ed25519PublicKey, Ed25519Signature};
use wasm_bindgen::prelude::*;

fn js_err(error: impl Display) -> JsValue {
    JsValue::from_str(&error.to_string())
}

fn json_string(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for character in value.chars() {
        match character {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            character if (character as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", character as u32);
            }
            character => out.push(character),
        }
    }
    out.push('"');
    out
}

fn pickle_key_32(key: &str) -> [u8; 32] {
    if key.len() == 64 && key.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        let mut out = [0u8; 32];
        for (index, chunk) in key.as_bytes().chunks_exact(2).enumerate() {
            let byte = u8::from_str_radix(std::str::from_utf8(chunk).unwrap_or("00"), 16)
                .unwrap_or_default();
            out[index] = byte;
        }
        return out;
    }

    Sha256::digest(key.as_bytes()).into()
}

fn message_from(type_: usize, body: &str) -> Result<OlmMessage, JsValue> {
    let bytes = vodozemac::base64_decode(body).map_err(js_err)?;
    OlmMessage::from_parts(type_, &bytes).map_err(js_err)
}

fn message_json(message: OlmMessage) -> String {
    let (type_, body) = message.to_parts();
    format!(
        r#"{{"type":{type_},"body":{}}}"#,
        json_string(&vodozemac::base64_encode(body))
    )
}

#[wasm_bindgen]
pub struct VodAccount {
    inner: Account,
}

#[wasm_bindgen]
impl VodAccount {
    #[wasm_bindgen(constructor)]
    pub fn new() -> VodAccount {
        VodAccount {
            inner: Account::new(),
        }
    }

    #[wasm_bindgen(js_name = identityKeys)]
    pub fn identity_keys(&self) -> String {
        let keys = self.inner.identity_keys();
        format!(
            r#"{{"curve25519":{},"ed25519":{}}}"#,
            json_string(&keys.curve25519.to_base64()),
            json_string(&keys.ed25519.to_base64())
        )
    }

    pub fn sign(&self, message: &str) -> String {
        self.inner.sign(message.as_bytes()).to_base64()
    }

    #[wasm_bindgen(js_name = generateOneTimeKeys)]
    pub fn generate_one_time_keys(&mut self, count: usize) {
        self.inner.generate_one_time_keys(count);
    }

    #[wasm_bindgen(js_name = oneTimeKeys)]
    pub fn one_time_keys(&self) -> String {
        let mut keys: Vec<_> = self
            .inner
            .one_time_keys()
            .into_iter()
            .map(|(id, key)| (String::from(id), key.to_base64()))
            .collect();
        keys.sort_by(|left, right| left.0.cmp(&right.0));
        let entries = keys
            .into_iter()
            .map(|(id, key)| format!("{}:{}", json_string(&id), json_string(&key)))
            .collect::<Vec<_>>()
            .join(",");
        format!("{{{entries}}}")
    }

    #[wasm_bindgen(js_name = markKeysAsPublished)]
    pub fn mark_keys_as_published(&mut self) {
        self.inner.mark_keys_as_published();
    }

    #[wasm_bindgen(js_name = maxOneTimeKeys)]
    pub fn max_one_time_keys(&self) -> usize {
        self.inner.max_number_of_one_time_keys()
    }

    #[wasm_bindgen(js_name = storedOneTimeKeyCount)]
    pub fn stored_one_time_key_count(&self) -> usize {
        self.inner.stored_one_time_key_count()
    }

    pub fn pickle(&self, key: &str) -> String {
        self.inner.pickle().encrypt(&pickle_key_32(key))
    }

    #[wasm_bindgen(js_name = fromPickle)]
    pub fn from_pickle(pickle: &str, key: &str) -> Result<VodAccount, JsValue> {
        let pickle = AccountPickle::from_encrypted(pickle, &pickle_key_32(key)).map_err(js_err)?;
        Ok(VodAccount {
            inner: Account::from_pickle(pickle),
        })
    }

    #[wasm_bindgen(js_name = fromLibolmPickle)]
    pub fn from_libolm_pickle(pickle: &str, key: &str) -> Result<VodAccount, JsValue> {
        let inner = Account::from_libolm_pickle(pickle, key.as_bytes()).map_err(js_err)?;
        Ok(VodAccount { inner })
    }

    #[wasm_bindgen(js_name = createOutboundSession)]
    pub fn create_outbound_session(
        &self,
        identity_key: &str,
        one_time_key: &str,
    ) -> Result<VodSession, JsValue> {
        let identity_key = Curve25519PublicKey::from_base64(identity_key).map_err(js_err)?;
        let one_time_key = Curve25519PublicKey::from_base64(one_time_key).map_err(js_err)?;
        let session = self
            .inner
            .create_outbound_session(SessionConfig::version_1(), identity_key, one_time_key)
            .map_err(js_err)?;
        Ok(VodSession::new(session))
    }

    #[wasm_bindgen(js_name = createInboundSession)]
    pub fn create_inbound_session(
        &mut self,
        identity_key: &str,
        pre_key: &str,
    ) -> Result<InboundResult, JsValue> {
        let identity_key = Curve25519PublicKey::from_base64(identity_key).map_err(js_err)?;
        let pre_key = PreKeyMessage::from_base64(pre_key).map_err(js_err)?;
        let result = self
            .inner
            .create_inbound_session(SessionConfig::version_1(), identity_key, &pre_key)
            .map_err(js_err)?;
        let plaintext = String::from_utf8(result.plaintext).map_err(js_err)?;
        Ok(InboundResult {
            session: VodSession::new(result.session),
            plaintext,
        })
    }
}

impl Default for VodAccount {
    fn default() -> Self {
        Self::new()
    }
}

#[wasm_bindgen]
pub struct VodSession {
    inner: Rc<RefCell<Session>>,
}

impl VodSession {
    fn new(inner: Session) -> Self {
        VodSession {
            inner: Rc::new(RefCell::new(inner)),
        }
    }
}

impl Clone for VodSession {
    fn clone(&self) -> Self {
        VodSession {
            inner: Rc::clone(&self.inner),
        }
    }
}

#[wasm_bindgen]
impl VodSession {
    #[wasm_bindgen(js_name = sessionId)]
    pub fn session_id(&self) -> String {
        self.inner.borrow().session_id()
    }

    #[wasm_bindgen(js_name = hasReceivedMessage)]
    pub fn has_received_message(&self) -> bool {
        self.inner.borrow().has_received_message()
    }

    pub fn encrypt(&self, plaintext: &str) -> Result<String, JsValue> {
        let message = self
            .inner
            .borrow_mut()
            .encrypt(plaintext.as_bytes())
            .map_err(js_err)?;
        Ok(message_json(message))
    }

    pub fn decrypt(&self, type_: usize, body: &str) -> Result<String, JsValue> {
        let message = message_from(type_, body)?;
        let plaintext = self.inner.borrow_mut().decrypt(&message).map_err(js_err)?;
        String::from_utf8(plaintext).map_err(js_err)
    }

    pub fn pickle(&self, key: &str) -> String {
        self.inner.borrow().pickle().encrypt(&pickle_key_32(key))
    }

    #[wasm_bindgen(js_name = fromPickle)]
    pub fn from_pickle(pickle: &str, key: &str) -> Result<VodSession, JsValue> {
        let pickle = SessionPickle::from_encrypted(pickle, &pickle_key_32(key)).map_err(js_err)?;
        Ok(VodSession::new(Session::from_pickle(pickle)))
    }

    #[wasm_bindgen(js_name = fromLibolmPickle)]
    pub fn from_libolm_pickle(pickle: &str, key: &str) -> Result<VodSession, JsValue> {
        let inner = Session::from_libolm_pickle(pickle, key.as_bytes()).map_err(js_err)?;
        Ok(VodSession::new(inner))
    }
}

#[wasm_bindgen]
pub struct InboundResult {
    session: VodSession,
    plaintext: String,
}

#[wasm_bindgen]
impl InboundResult {
    pub fn session(&self) -> VodSession {
        self.session.clone()
    }

    pub fn plaintext(&self) -> String {
        self.plaintext.clone()
    }
}

#[wasm_bindgen(js_name = verifySignature)]
pub fn verify_signature(
    signing_key: &str,
    message: &str,
    signature: &str,
) -> Result<bool, JsValue> {
    let signing_key = Ed25519PublicKey::from_base64(signing_key).map_err(js_err)?;
    let signature = Ed25519Signature::from_base64(signature).map_err(js_err)?;
    Ok(signing_key.verify(message.as_bytes(), &signature).is_ok())
}
