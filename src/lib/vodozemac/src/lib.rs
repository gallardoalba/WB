use std::cell::RefCell;
use std::fmt::{Display, Write};
use std::rc::Rc;

use js_sys::{Error as JsError, Reflect};
use vodozemac::olm::{
    Account, AccountPickle, OlmMessage, PreKeyMessage, Session, SessionConfig, SessionPickle,
};
use vodozemac::{Curve25519PublicKey, Ed25519PublicKey, Ed25519Signature};
use wasm_bindgen::prelude::*;
use zeroize::Zeroize;

fn js_error(code: &str, recoverable: bool, error: impl Display) -> JsValue {
    let error = JsError::new(&error.to_string());
    let _ = Reflect::set(
        error.as_ref(),
        &JsValue::from_str("code"),
        &JsValue::from_str(code),
    );
    let _ = Reflect::set(
        error.as_ref(),
        &JsValue::from_str("recoverable"),
        &JsValue::from_bool(recoverable),
    );
    error.into()
}

fn invalid_key(error: impl Display) -> JsValue {
    js_error("invalid-key", false, error)
}

fn invalid_pickle(error: impl Display) -> JsValue {
    js_error("invalid-pickle", false, error)
}

fn invalid_message(error: impl Display) -> JsValue {
    js_error("invalid-message", false, error)
}

fn invalid_plaintext(error: impl Display) -> JsValue {
    js_error("invalid-plaintext", false, error)
}

fn invalid_signature(error: impl Display) -> JsValue {
    js_error("invalid-signature", false, error)
}

fn resource_limit(error: impl Display) -> JsValue {
    js_error("resource-limit", true, error)
}

fn session_error(error: impl Display) -> JsValue {
    js_error("session-error", true, error)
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

fn hex_nibble(byte: u8) -> Result<u8, JsValue> {
    match byte {
        b'0'..=b'9' => Ok(byte - b'0'),
        b'a'..=b'f' => Ok(byte - b'a' + 10),
        b'A'..=b'F' => Ok(byte - b'A' + 10),
        _ => Err(invalid_key(
            "La clave de pickle debe ser hexadecimal de 64 caracteres.",
        )),
    }
}

fn pickle_key_32(key: &str) -> Result<[u8; 32], JsValue> {
    if key.len() != 64 {
        return Err(invalid_key(
            "La clave de pickle debe tener exactamente 64 caracteres hexadecimales.",
        ));
    }
    let bytes = key.as_bytes();
    let mut out = [0u8; 32];
    for (index, slot) in out.iter_mut().enumerate() {
        let high = hex_nibble(bytes[index * 2])?;
        let low = hex_nibble(bytes[index * 2 + 1])?;
        *slot = (high << 4) | low;
    }
    Ok(out)
}

fn message_from(type_: usize, body: &str) -> Result<OlmMessage, JsValue> {
    let bytes = vodozemac::base64_decode(body).map_err(invalid_message)?;
    OlmMessage::from_parts(type_, &bytes).map_err(invalid_message)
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
    pub fn generate_one_time_keys(&mut self, count: usize) -> Result<(), JsValue> {
        let maximum = self.inner.max_number_of_one_time_keys();
        if count > maximum {
            return Err(resource_limit(format!(
                "No se pueden generar {count} claves de un solo uso; el máximo es {maximum}."
            )));
        }
        self.inner.generate_one_time_keys(count);
        Ok(())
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

    pub fn pickle(&self, key: &str) -> Result<String, JsValue> {
        Ok(self.inner.pickle().encrypt(&pickle_key_32(key)?))
    }

    #[wasm_bindgen(js_name = fromPickle)]
    pub fn from_pickle(pickle: &str, key: &str) -> Result<VodAccount, JsValue> {
        let pickle =
            AccountPickle::from_encrypted(pickle, &pickle_key_32(key)?).map_err(invalid_pickle)?;
        Ok(VodAccount {
            inner: Account::from_pickle(pickle),
        })
    }

    #[wasm_bindgen(js_name = fromLibolmPickle)]
    pub fn from_libolm_pickle(pickle: &str, key: &str) -> Result<VodAccount, JsValue> {
        let inner = Account::from_libolm_pickle(pickle, key.as_bytes()).map_err(invalid_pickle)?;
        Ok(VodAccount { inner })
    }

    #[wasm_bindgen(js_name = createOutboundSession)]
    pub fn create_outbound_session(
        &self,
        identity_key: &str,
        one_time_key: &str,
    ) -> Result<VodSession, JsValue> {
        let identity_key = Curve25519PublicKey::from_base64(identity_key).map_err(invalid_key)?;
        let one_time_key = Curve25519PublicKey::from_base64(one_time_key).map_err(invalid_key)?;
        let session = self
            .inner
            .create_outbound_session(SessionConfig::version_1(), identity_key, one_time_key)
            .map_err(session_error)?;
        Ok(VodSession::new(session))
    }

    #[wasm_bindgen(js_name = createInboundSession)]
    pub fn create_inbound_session(
        &mut self,
        identity_key: &str,
        pre_key: &str,
    ) -> Result<InboundResult, JsValue> {
        let identity_key = Curve25519PublicKey::from_base64(identity_key).map_err(invalid_key)?;
        let pre_key = PreKeyMessage::from_base64(pre_key).map_err(invalid_message)?;
        let result = self
            .inner
            .create_inbound_session(SessionConfig::version_1(), identity_key, &pre_key)
            .map_err(session_error)?;
        // El prekey ya consumió la OTK. Si el contenido no es UTF-8, se
        // devuelve con reemplazo para no perder también la sesión: el cliente
        // valida el sobre de aplicación y puede conservar la sesión para los
        // mensajes posteriores.
        let plaintext = String::from_utf8_lossy(&result.plaintext).into_owned();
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
            .map_err(session_error)?;
        Ok(message_json(message))
    }

    pub fn decrypt(&self, type_: usize, body: &str) -> Result<String, JsValue> {
        let message = message_from(type_, body)?;
        let plaintext = self
            .inner
            .borrow_mut()
            .decrypt(&message)
            .map_err(session_error)?;
        String::from_utf8(plaintext).map_err(invalid_plaintext)
    }

    pub fn pickle(&self, key: &str) -> Result<String, JsValue> {
        Ok(self.inner.borrow().pickle().encrypt(&pickle_key_32(key)?))
    }

    #[wasm_bindgen(js_name = fromPickle)]
    pub fn from_pickle(pickle: &str, key: &str) -> Result<VodSession, JsValue> {
        let pickle =
            SessionPickle::from_encrypted(pickle, &pickle_key_32(key)?).map_err(invalid_pickle)?;
        Ok(VodSession::new(Session::from_pickle(pickle)))
    }

    #[wasm_bindgen(js_name = fromLibolmPickle)]
    pub fn from_libolm_pickle(pickle: &str, key: &str) -> Result<VodSession, JsValue> {
        let inner = Session::from_libolm_pickle(pickle, key.as_bytes()).map_err(invalid_pickle)?;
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

    /// Consume el plaintext del resultado. Las copias que ya estén en strings
    /// de JavaScript no se pueden borrar de forma segura.
    #[wasm_bindgen(js_name = takePlaintext)]
    pub fn take_plaintext(&mut self) -> String {
        std::mem::take(&mut self.plaintext)
    }
}

impl Drop for InboundResult {
    fn drop(&mut self) {
        self.plaintext.zeroize();
    }
}

#[wasm_bindgen(js_name = verifySignature)]
pub fn verify_signature(
    signing_key: &str,
    message: &str,
    signature: &str,
) -> Result<bool, JsValue> {
    let signing_key = Ed25519PublicKey::from_base64(signing_key).map_err(invalid_key)?;
    let signature = Ed25519Signature::from_base64(signature).map_err(invalid_signature)?;
    Ok(signing_key.verify(message.as_bytes(), &signature).is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    use vodozemac::base64_encode;
    use vodozemac::olm::{Account, SessionConfig};

    #[test]
    fn un_prekey_con_plaintext_no_utf8_no_pierde_la_sesion() {
        let alice = Account::new();
        let mut bob = Account::new();
        bob.generate_one_time_keys(1);
        let bob_identity = bob.identity_keys().curve25519;
        let bob_otk = bob
            .one_time_keys()
            .values()
            .next()
            .cloned()
            .expect("OTK de Bob");
        let mut session = alice
            .create_outbound_session(SessionConfig::version_1(), bob_identity, bob_otk)
            .expect("sesión saliente");
        let message = session.encrypt([0xff, 0xfe]).expect("cifrar bytes");
        let (_, body) = message.to_parts();
        let mut wrapper = VodAccount { inner: bob };
        let mut result = wrapper
            .create_inbound_session(
                &alice.identity_keys().curve25519.to_base64(),
                &base64_encode(&body),
            )
            .expect("el prekey inválido no debe perder la sesión");
        assert!(result.take_plaintext().contains('\u{FFFD}'));
        assert!(!result.session().session_id().is_empty());
    }

    #[test]
    fn la_sesion_compartida_sobrevive_al_resultado() {
        let alice = Account::new();
        let mut bob = Account::new();
        bob.generate_one_time_keys(1);
        let bob_identity = bob.identity_keys().curve25519;
        let bob_otk = bob
            .one_time_keys()
            .values()
            .next()
            .cloned()
            .expect("OTK de Bob");
        let mut session = alice
            .create_outbound_session(SessionConfig::version_1(), bob_identity, bob_otk)
            .expect("sesión saliente");
        let message = session.encrypt([1u8, 2, 3]).expect("cifrar bytes");
        let (_, body) = message.to_parts();
        let mut wrapper = VodAccount { inner: bob };
        let result = wrapper
            .create_inbound_session(
                &alice.identity_keys().curve25519.to_base64(),
                &base64_encode(&body),
            )
            .expect("prekey válido");
        let session_handle = result.session();
        drop(result);
        assert!(!session_handle.session_id().is_empty());
    }
}
