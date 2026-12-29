package com.bingocriollo.app

import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.asn1.x509.BasicConstraints
import org.bouncycastle.asn1.x509.Extension
import org.bouncycastle.asn1.x509.GeneralName
import org.bouncycastle.asn1.x509.GeneralNames
import org.bouncycastle.asn1.x509.KeyUsage
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import java.io.InputStream
import java.io.OutputStream
import java.math.BigInteger
import java.net.InetAddress
import java.net.Socket
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.SecureRandom
import java.util.Date
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket

/**
 * Proxy TLS liviano (0.0.0.0:3443 -> 127.0.0.1:3000) con certificado autofirmado local
 * generado 100% offline. Permite abrir /bolillero por HTTPS/WSS desde Smart TVs.
 */
class TlsReverseProxy(
    private val httpsPort: Int,
    private val targetHttpPort: Int,
    private val ip: String
) {
    private val running = AtomicBoolean(false)
    private var serverSocket: SSLServerSocket? = null
    private val executor = Executors.newCachedThreadPool()

    fun start() {
        if (!running.compareAndSet(false, true)) return

        val sslContext = buildSelfSignedSslContext(ip)
        val socket = sslContext.serverSocketFactory.createServerSocket(
            httpsPort,
            50,
            InetAddress.getByName("0.0.0.0")
        ) as SSLServerSocket
        serverSocket = socket

        executor.execute {
            while (running.get()) {
                try {
                    val clientSocket = socket.accept()
                    executor.execute { pipeConnection(clientSocket) }
                } catch (_: Exception) {
                    if (!running.get()) break
                }
            }
        }
    }

    fun stop() {
        running.set(false)
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        serverSocket = null
        executor.shutdownNow()
    }

    private fun pipeConnection(clientSocket: Socket) {
        var upstream: Socket? = null
        try {
            upstream = Socket("127.0.0.1", targetHttpPort)
            val cIn = clientSocket.getInputStream()
            val cOut = clientSocket.getOutputStream()
            val uIn = upstream.getInputStream()
            val uOut = upstream.getOutputStream()

            val t1 = executor.submit { copyStream(cIn, uOut) }
            copyStream(uIn, cOut)
            t1.cancel(true)
        } catch (_: Exception) {
        } finally {
            try {
                upstream?.close()
            } catch (_: Exception) {
            }
            try {
                clientSocket.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun copyStream(input: InputStream, output: OutputStream) {
        val buf = ByteArray(8192)
        try {
            while (true) {
                val read = input.read(buf)
                if (read == -1) break
                output.write(buf, 0, read)
                output.flush()
            }
        } catch (_: Exception) {
        }
    }

    private fun buildSelfSignedSslContext(localIp: String): SSLContext {
        val random = SecureRandom()
        val keyPairGen = KeyPairGenerator.getInstance("RSA")
        keyPairGen.initialize(2048, random)
        val keyPair = keyPairGen.generateKeyPair()

        val now = Date(System.currentTimeMillis() - 60_000L)
        val expires = Date(System.currentTimeMillis() + 365L * 24L * 60L * 60L * 1000L)
        val serial = BigInteger(128, random).abs()
        val cn = if (localIp.isNotBlank()) localIp else "localhost"
        val subject = X500Name("CN=$cn")

        val builder = JcaX509v3CertificateBuilder(
            subject,
            serial,
            now,
            expires,
            subject,
            keyPair.public
        )

        builder.addExtension(Extension.basicConstraints, true, BasicConstraints(false))
        builder.addExtension(
            Extension.keyUsage,
            true,
            KeyUsage(KeyUsage.digitalSignature or KeyUsage.keyEncipherment)
        )

        val altNames = mutableListOf(
            GeneralName(GeneralName.dNSName, "localhost"),
            GeneralName(GeneralName.iPAddress, "127.0.0.1")
        )
        if (localIp.isNotBlank() && localIp != "127.0.0.1") {
            altNames.add(GeneralName(GeneralName.iPAddress, localIp))
        }
        builder.addExtension(
            Extension.subjectAlternativeName,
            false,
            GeneralNames(altNames.toTypedArray())
        )

        val signer = JcaContentSignerBuilder("SHA256withRSA").build(keyPair.private)
        val certHolder = builder.build(signer)
        val cert = JcaX509CertificateConverter().getCertificate(certHolder)

        val password = "bingo".toCharArray()
        val keyStore = KeyStore.getInstance("PKCS12")
        keyStore.load(null, null)
        keyStore.setKeyEntry("bingo", keyPair.private, password, arrayOf(cert))

        val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
        kmf.init(keyStore, password)

        val sslContext = SSLContext.getInstance("TLS")
        sslContext.init(kmf.keyManagers, null, random)
        return sslContext
    }
}
