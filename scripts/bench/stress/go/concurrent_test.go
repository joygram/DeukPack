package deukpack

import (
	"fmt"
	"reflect"
	"sync"
	"testing"
	"time"
)

func TestConcurrentBundles(t *testing.T) {
	const workers, iterations = 8, 12500
	var group sync.WaitGroup
	start := time.Now()
	for w := 0; w < workers; w++ {
		group.Add(1)
		go func(worker int) {
			defer group.Done()
			for i := 0; i < iterations; i++ {
				value := Bundles{Numbers: []int32{int32(i), int32(worker)}, Grid: [][]int64{{-1, 1<<53 + int64(i)}}, Origin: &Point{X: int32(worker), Y: int32(i)}, Names: map[int64]string{int64(i): "서울"}}
				wire, err := Pack(value)
				if err != nil {
					t.Error(err)
					return
				}
				var back Bundles
				if err := Unpack(wire, &back); err != nil || !reflect.DeepEqual(back, value) {
					t.Errorf("worker %d iteration %d mismatch: %v", worker, i, err)
					return
				}
				if err := Unpack(wire[:len(wire)-1], &back); err == nil || !reflect.DeepEqual(back, value) {
					t.Errorf("worker %d iteration %d truncated input", worker, i)
					return
				}
			}
		}(w)
	}
	group.Wait()
	if !t.Failed() {
		fmt.Printf("concurrent: %d round trips and %d truncations in %v\n", workers*iterations, workers*iterations, time.Since(start))
	}
}
