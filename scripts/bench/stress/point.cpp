#include "sercat.codec.hpp"
#include <chrono>
#include <iostream>

int main() {
    sercat::Point value;
    value.x = -1;
    value.y = 256;
    for (int batch = 0; batch <= 5; ++batch) {
        const auto start = std::chrono::steady_clock::now();
        for (int i = 0; i < 100000; ++i) {
            sercat::Point back;
            sercat::DpUnpack(back, sercat::DpPack(value, "dppack"), "dppack");
            if (back.x != value.x || back.y != value.y) return 1;
        }
        if (batch) std::cout << std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count() << '\n';
    }
}
