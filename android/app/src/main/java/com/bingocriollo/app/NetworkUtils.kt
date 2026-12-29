package com.bingocriollo.app

import java.net.Inet4Address
import java.net.NetworkInterface

object NetworkUtils {

    private val IGNORED_IFACE_REGEX =
        Regex("^(lo|dummy|rmnet|ccmni|pdp|tun|tap|ppp|v4-|clat|sit|ip6tnl).*", RegexOption.IGNORE_CASE)

    private val PREFERRED_IFACE_REGEX =
        Regex("^(wlan|ap|swlan|wifi|eth|rndis).*", RegexOption.IGNORE_CASE)

    fun detectLocalIPv4(): String {
        val candidates = mutableListOf<Pair<String, Int>>()

        try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return "127.0.0.1"
            while (interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue

                val name = iface.name ?: ""
                val isIgnored = IGNORED_IFACE_REGEX.matches(name)
                val isPreferred = PREFERRED_IFACE_REGEX.matches(name)

                val addresses = iface.inetAddresses
                while (addresses.hasMoreElements()) {
                    val addr = addresses.nextElement()
                    if (addr.isLoopbackAddress || addr !is Inet4Address) continue
                    val ip = addr.hostAddress ?: continue
                    if (ip == "127.0.0.1") continue

                    var score = 0
                    when {
                        ip.startsWith("192.168.") -> score += 100
                        ip.startsWith("10.") -> score += 85
                        isPrivate172(ip) -> score += 75
                        !ip.startsWith("169.254.") -> score += 20
                        else -> score -= 50
                    }

                    if (isPreferred) score += 30
                    if (isIgnored) score -= 120

                    candidates.add(ip to score)
                }
            }
        } catch (_: Exception) {
            return "127.0.0.1"
        }

        return candidates.maxByOrNull { it.second }?.first ?: "127.0.0.1"
    }

    private fun isPrivate172(ip: String): Boolean {
        val parts = ip.split(".")
        if (parts.size != 4) return false
        val a = parts[0].toIntOrNull() ?: return false
        val b = parts[1].toIntOrNull() ?: return false
        return a == 172 && b in 16..31
    }
}
